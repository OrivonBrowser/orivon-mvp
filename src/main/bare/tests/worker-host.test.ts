import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import type { Duplex } from 'node:stream'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { appDataRoot } from '../../../broker/grants/origin-hash.js'
import type { StartedProcess } from '../bare-process.js'
import { LIMITS } from '../../../contracts/index.js'
import { ROUTE_RECHECK_MS, bareWorkerPaths, createBareWorkerHost, installBareWorkerHost, startBareWorker, stopBareWorkers } from '../worker-host.js'
import type { BareProcess, BareRefusal, BareRuntime, BareWorkerHostDeps, StopReason, WorkerDeclaration } from '../worker-host.js'
import { ECHO_WORKER, memoryPack } from './pack-fixtures.js'

const LISTED = 'https://k51qzi5uqu5dlisted.ipns.orivon'
const LOOPBACK = 'http://127.0.0.1:5173'
const OTHER = 'https://example.com'
const KEY = 'k51qzi5uqu5dlisted'

let userData: string
const hosts: Array<ReturnType<typeof createBareWorkerHost>> = []
beforeEach(async () => { userData = await mkdtemp(join(tmpdir(), 'orivon-bare-host-')) })
afterEach(async () => {
  vi.useRealTimers()
  for (const host of hosts.splice(0)) {
    host.dispose()
    await host.stopAll('quit')
  }
  installBareWorkerHost(undefined)
  await rm(userData, { recursive: true, force: true })
})

function setup (changes: { runtime?: BareRuntime, declaration?: WorkerDeclaration | undefined, files?: Record<string, string>, packJson?: unknown, deps?: Partial<BareWorkerHostDeps> } = {}) {
  const state = {
    granted: new Set<string>([LISTED]),
    asked: [] as string[],
    answer: true,
    route: undefined as string | undefined,
    listed: new Map<string, string>([[LISTED, KEY]]),
    runtime: changes.runtime ?? { ok: true as const, path: process.execPath, version: 'test' },
    order: [] as string[],
    revoked: [] as Array<(origin: string) => void>,
    unlisted: [] as Array<() => void>,
    routeChanged: [] as Array<() => void>,
    pageGone: new Map<string, () => void>(),
    pages: new Map<string, number>(),
    declared: 'declaration' in changes ? changes.declaration : { pack: 'pack/', entries: ['main.js'] }
  }
  const pack = memoryPack(changes.files ?? { 'main.js': ECHO_WORKER }, changes.packJson)
  const logs: string[] = []
  const deps: BareWorkerHostDeps = {
    consent: {
      granted: (origin) => state.granted.has(origin),
      ask: async (origin) => { state.order.push('consent'); state.asked.push(origin); if (state.answer) state.granted.add(origin); return state.answer },
      onRevoked: (listener) => { state.revoked.push(listener); return () => undefined }
    },
    allowList: { listedKeyOf: (origin) => state.listed.get(origin) ?? null, onChange: (listener) => { state.unlisted.push(listener); return () => undefined } },
    routeRefusal: async () => { state.order.push('route'); return state.route },
    onRouteChange: (listener) => { state.routeChanged.push(listener); return () => undefined },
    runtime: async () => { state.order.push('runtime'); return state.runtime },
    declaration: async () => { state.order.push('entry'); return state.declared },
    packSource: () => { state.order.push('pack'); return pack.source },
    userDataPath: userData,
    limits: { barePackMaxFiles: 100, barePackMaxBytes: 1_000_000, bareStopGraceMs: 400, bareWorkers: 8 },
    pages: { countAt: (origin) => state.pages.get(origin) ?? 1, onceEmpty: (origin, listener) => { state.pageGone.set(origin, listener); return () => { state.pageGone.delete(origin) } } },
    log: (line) => { logs.push(line) },
    ...changes.deps
  }
  const host = createBareWorkerHost(deps)
  hosts.push(host)
  return { host, state, pack, logs }
}

const refusalOf = (answer: BareProcess | BareRefusal): BareRefusal => {
  if ('gate' in answer) return answer
  throw new Error('the worker started')
}
const workerOf = (answer: BareProcess | BareRefusal): BareProcess => {
  if ('gate' in answer) throw new Error(`refused at ${answer.gate}: ${answer.message}`)
  return answer
}

describe('the first gate: who may run a worker, and whether the person is asked', () => {
  it('starts a listed key\'s app with no question, and runs it as a process with its four streams', async () => {
    const { host, state } = setup()
    const worker = workerOf(await host.start(LISTED, 'main.js', ['a'], undefined))
    expect(state.asked).toEqual([])
    const echoed = new Promise<string>((resolve) => { worker.ipc.once('data', (chunk: Buffer) => { resolve(chunk.toString()) }) })
    worker.ipc.write('ping')
    expect(await echoed).toBe('ping')
    expect(host.running()).toEqual([{ kind: 'listed', key: KEY, entry: 'main.js', pid: worker.pid, startedAt: expect.any(Number) }])
    worker.ipc.end()
    expect(await worker.exited).toEqual({ code: 0, signal: null })
    expect(host.running()).toEqual([])
  })

  it('asks for a page on this computer every time it is not granted, and starts it only on a yes', async () => {
    const no = setup()
    no.state.answer = false
    expect(refusalOf(await no.host.start(LOOPBACK, 'main.js', [], undefined))).toMatchObject({ code: 'denied', gate: 'consent' })
    expect(no.state.asked).toEqual([LOOPBACK])
    expect(no.state.order).toEqual(['consent'])
    const yes = setup()
    const worker = workerOf(await yes.host.start(LOOPBACK, 'main.js', [], undefined))
    expect(yes.state.asked).toEqual([LOOPBACK])
    expect(yes.host.running()[0]).toMatchObject({ kind: 'loopback', key: null })
    worker.ipc.end()
    await worker.exited
  })

  it('does not ask a granted page on this computer again', async () => {
    const { host, state } = setup()
    state.granted.add(LOOPBACK)
    const worker = workerOf(await host.start(LOOPBACK, 'main.js', [], undefined))
    expect(state.asked).toEqual([])
    worker.ipc.end()
    await worker.exited
  })

  it('refuses any other origin, and a listed key the person turned off, without asking', async () => {
    const { host, state } = setup()
    expect(refusalOf(await host.start(OTHER, 'main.js', [], undefined))).toMatchObject({ code: 'denied', gate: 'consent' })
    state.granted.delete(LISTED)
    expect(refusalOf(await host.start(LISTED, 'main.js', [], undefined))).toMatchObject({ code: 'denied', gate: 'consent', message: expect.stringContaining('turned off') })
    state.listed.delete(LISTED)
    expect(refusalOf(await host.start(LISTED, 'main.js', [], undefined))).toMatchObject({ code: 'denied', gate: 'consent' })
    expect(state.asked).toEqual([])
    expect(state.order).toEqual([])
  })
})

describe('the gates after it, in their order', () => {
  it('stops at the route gate before the runtime is looked at', async () => {
    const { host, state } = setup()
    state.route = 'a tunnel applies'
    expect(refusalOf(await host.start(LISTED, 'main.js', [], undefined))).toEqual({ code: 'unavailable', gate: 'route', message: 'a tunnel applies' })
    expect(state.order).toEqual(['route'])
  })

  it('stops at the runtime gate with the runtime\'s reason, before the manifest is read', async () => {
    const { host, state } = setup({ runtime: { ok: false, reason: 'mismatch', detail: 'the file differs from its pin' } })
    expect(refusalOf(await host.start(LISTED, 'main.js', [], undefined))).toMatchObject({ code: 'unavailable', gate: 'runtime', message: expect.stringContaining('mismatch') })
    expect(state.order).toEqual(['route', 'runtime'])
  })

  it('runs consent, route, runtime, manifest entry and pack in that order', async () => {
    const { host, state } = setup()
    state.granted.delete(LOOPBACK)
    const worker = workerOf(await host.start(LOOPBACK, 'main.js', [], undefined))
    expect(state.order.slice(0, 5)).toEqual(['consent', 'route', 'runtime', 'entry', 'pack'])
    worker.ipc.end()
    await worker.exited
  })

  it.each([
    ['an entry the manifest does not list', 'other.js', { pack: 'pack/', entries: ['main.js'] }],
    ['an entry that climbs out of the pack', '../main.js', { pack: 'pack/', entries: ['../main.js'] }],
    ['an app that declares no worker', 'main.js', undefined],
    ['a pack folder that is not one', 'main.js', { pack: '/abs/', entries: ['main.js'] }]
  ])('refuses %s at the entry gate', async (_what, entry, declaration) => {
    const { host } = setup({ declaration })
    expect(refusalOf(await host.start(LISTED, entry, [], undefined))).toMatchObject({ code: 'invalid', gate: 'entry' })
  })

  it('refuses arguments that are not a list of strings without a NUL, or are too many', async () => {
    const { host } = setup()
    for (const args of [['a\0b'], [1], 'x', Array.from({ length: 300 }, () => 'a'), ['x'.repeat(31_000)]]) {
      expect(refusalOf(await host.start(LISTED, 'main.js', args as unknown as string[], undefined))).toMatchObject({ code: 'invalid', gate: 'entry' })
    }
  })

  it('refuses a pack that cannot be read, that fails its listing, or that does not hold the entry', async () => {
    const unreadable = setup({ deps: { packSource: () => ({ read: async () => ({ ok: false, reason: 'the app has none' }) }) } })
    expect(refusalOf(await unreadable.host.start(LISTED, 'main.js', [], undefined))).toMatchObject({ code: 'invalid', gate: 'pack', message: expect.stringContaining('the app has none') })
    const noEntry = setup({ files: { 'lib.js': 'x' } })
    expect(refusalOf(await noEntry.host.start(LISTED, 'main.js', [], undefined))).toMatchObject({ code: 'invalid', gate: 'pack', message: expect.stringContaining('does not hold this entry') })
    const climbing = setup({ files: {}, packJson: { format: 'orivon-bare-pack/1', files: [{ path: '../x.js', bytes: 1, sha256: 'a'.repeat(64) }] } })
    expect(refusalOf(await climbing.host.start(LISTED, 'main.js', [], undefined))).toMatchObject({ code: 'invalid', gate: 'pack' })
  })

  it('refuses at the spawn gate when the process does not start, and says what the system said', async () => {
    const { host } = setup({ runtime: { ok: true, path: join(userData, 'no-such-runtime'), version: 'x' } })
    expect(refusalOf(await host.start(LISTED, 'main.js', [], undefined))).toMatchObject({ code: 'unavailable', gate: 'spawn', message: expect.stringContaining('ENOENT') })
  })

  it('looks at the grant and the route again after the waits, and refuses if either went', async () => {
    const revoked = setup()
    revoked.pack.source.read = new Proxy(revoked.pack.source.read, { apply: (target, self, args: [string, number]) => { revoked.state.granted.delete(LISTED); return Reflect.apply(target, self, args) as never } })
    expect(refusalOf(await revoked.host.start(LISTED, 'main.js', [], undefined))).toMatchObject({ code: 'denied', gate: 'consent', message: expect.stringContaining('withdrawn') })
    const routed = setup()
    const read = routed.pack.source.read
    routed.pack.source.read = async (path, max) => { routed.state.route = 'a tunnel came on'; return await read(path, max) }
    expect(refusalOf(await routed.host.start(LISTED, 'main.js', [], undefined))).toMatchObject({ code: 'unavailable', gate: 'route', message: 'a tunnel came on' })
  })

  it('answers a gate that throws with a refusal, never an exception', async () => {
    const { host } = setup({ deps: { declaration: async () => { throw new Error('the broker is gone') } } })
    expect(refusalOf(await host.start(LISTED, 'main.js', [], undefined))).toEqual({ code: 'unavailable', gate: 'internal', message: 'the broker is gone' })
  })

  it('keeps the last refusals with their gate, and writes each to the log without the page\'s address', async () => {
    const { host, state, logs } = setup()
    await host.start(OTHER, 'main.js', [], undefined)
    state.route = 'a tunnel applies'
    await host.start(LISTED, 'main.js', [], undefined)
    expect(host.refusals().map(({ kind, gate, code }) => ({ kind, gate, code }))).toEqual([{ kind: 'other', gate: 'consent', code: 'denied' }, { kind: 'listed', gate: 'route', code: 'unavailable' }])
    expect(logs.join('\n')).toContain('refused at the route gate')
    expect(logs.join('\n')).not.toContain('example.com')
    expect(logs.join('\n')).not.toContain('ipns.orivon')
    for (let index = 0; index < 30; index += 1) await host.start(OTHER, 'main.js', [], undefined)
    expect(host.refusals()).toHaveLength(16)
  })
})

describe('stopping', () => {
  async function running (changes: Parameters<typeof setup>[0] = {}) {
    const made = setup(changes)
    const worker = workerOf(await made.host.start(LISTED, 'main.js', [], undefined))
    return { ...made, worker }
  }

  it.each([
    ['the grant is revoked', 'revoked', (state: ReturnType<typeof setup>['state']) => { for (const listener of state.revoked) listener(LISTED) }],
    ['the key leaves the list', 'unlisted', (state: ReturnType<typeof setup>['state']) => { state.listed.delete(LISTED); for (const listener of state.unlisted) listener() }],
    ['a route comes on', 'route', (state: ReturnType<typeof setup>['state']) => { state.route = 'a tunnel came on'; for (const listener of state.routeChanged) listener() }],
    ['the last page closes', 'last-page', (state: ReturnType<typeof setup>['state']) => { state.pageGone.get(LISTED)?.() }]
  ] as const)('when %s, with the reason kept for the page', async (_what, reason: StopReason, trigger) => {
    const { worker, state } = await running()
    trigger(state)
    expect(await worker.exited).toEqual({ code: 0, signal: null })
    expect(worker.stopReason()).toBe(reason)
  })

  it('tells the page of a stop before the worker\'s IPC stream is closed, so a worker that leaves at once is still a revocation', async () => {
    const { worker, state } = await running()
    const order: string[] = []
    worker.onStopping((reason) => { order.push(`told ${reason}`) })
    worker.ipc.once('finish', () => { order.push('ipc closed') })
    for (const listener of state.revoked) listener(LISTED)
    await worker.exited
    expect(order).toEqual(['told revoked', 'ipc closed'])
    const late: string[] = []
    worker.onStopping((reason) => { late.push(reason) })
    expect(late).toEqual(['revoked'])
  })

  it('keeps the first reason when the page\'s revocation asks the host to stop the worker again while it is being told', async () => {
    const { host, worker, state, logs } = await running()
    worker.onStopping(() => { void host.stop(LISTED, 'revoked') })
    state.listed.delete(LISTED)
    for (const listener of state.unlisted) listener()
    await worker.exited
    expect(worker.stopReason()).toBe('unlisted')
    expect(logs.filter((line) => line.includes('stopping a worker'))).toHaveLength(1)
  })

  it('stops a worker that a route reached while no event said so, at the next look', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    const { worker, state } = await running()
    state.route = 'a proxy applies'
    vi.advanceTimersByTime(ROUTE_RECHECK_MS)
    await worker.exited
    expect(worker.stopReason()).toBe('route')
  })

  it('stops one worker when its handle is released, in the stop order, and leaves the others', async () => {
    const made = setup()
    const first = workerOf(await made.host.start(LISTED, 'main.js', [], undefined))
    const second = workerOf(await made.host.start(LISTED, 'main.js', [], undefined))
    await first.stop()
    expect(await first.exited).toEqual({ code: 0, signal: null })
    expect(first.stopReason()).toBe('released')
    expect(second.stopReason()).toBeUndefined()
    expect(made.host.running()).toHaveLength(1)
    await second.stop()
  })

  it('stops a worker that was started with no page left', async () => {
    const made = setup()
    made.state.pages.set(LISTED, 0)
    const worker = workerOf(await made.host.start(LISTED, 'main.js', [], undefined))
    await worker.exited
    expect(worker.stopReason()).toBe('last-page')
  })

  it('stops every worker at quit, and only the origin asked for by stopBareWorkers', async () => {
    const made = setup()
    made.state.granted.add(LOOPBACK)
    const listed = workerOf(await made.host.start(LISTED, 'main.js', [], undefined))
    const loopback = workerOf(await made.host.start(LOOPBACK, 'main.js', [], undefined))
    installBareWorkerHost(made.host)
    await stopBareWorkers(LISTED, 'revoked')
    await listed.exited
    expect(made.host.running().map((worker) => worker.kind)).toEqual(['loopback'])
    await made.host.stopAll('quit')
    await loopback.exited
    expect(loopback.stopReason()).toBe('quit')
  })

  it('kills a worker that does not exit when its stream ends, after the grace time', async () => {
    const made = setup({ files: { 'main.js': 'setInterval(() => {}, 1000)' } })
    const worker = workerOf(await made.host.start(LISTED, 'main.js', [], undefined))
    const before = Date.now()
    await made.host.stop(LISTED, 'revoked')
    expect(Date.now() - before).toBeGreaterThanOrEqual(380)
    expect((await worker.exited).signal).toBe('SIGKILL')
  })
})

describe('how many workers', () => {
  it('refuses a worker past LIMITS.bareWorkers of one origin at the limit gate, as unavailable', async () => {
    const processes: StartedProcess[] = []
    const { host, state } = setup({
      deps: {
        startProcess: async () => {
          const exited = new Promise<{ code: null, signal: null }>(() => undefined)
          const fake: StartedProcess = { ipc: new PassThrough() as unknown as Duplex, stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), pid: 1000 + processes.length, exited, kill: () => true }
          processes.push(fake)
          return { ok: true, process: fake }
        },
        stopProcess: async () => ({ code: 0, signal: null })
      }
    })
    for (let index = 0; index < LIMITS.bareWorkers; index += 1) workerOf(await host.start(LISTED, 'main.js', [], undefined))
    expect(refusalOf(await host.start(LISTED, 'main.js', [], undefined))).toMatchObject({ code: 'unavailable', gate: 'limit', message: `this app already runs ${String(LIMITS.bareWorkers)} workers` })
    state.granted.add(LOOPBACK)
    workerOf(await host.start(LOOPBACK, 'main.js', [], undefined))
  })
})

describe('paths', () => {
  it('gives the real folder orivon.fs\'s root is on to a granted page, and refuses the rest', async () => {
    const { host } = setup()
    expect(await host.paths(LISTED, undefined)).toEqual({ root: join(appDataRoot(userData, LISTED), 'files'), separator: process.platform === 'win32' ? '\\' : '/' })
    expect(await host.paths(OTHER, undefined)).toMatchObject({ code: 'denied', gate: 'consent' })
  })
})

describe('the functions the broker calls', () => {
  it('refuse at the host gate while no host is installed, and reach the installed one after', async () => {
    expect(await startBareWorker(LISTED, 'main.js', [], undefined)).toEqual({ code: 'unavailable', gate: 'host', message: expect.any(String) })
    expect(await bareWorkerPaths(LISTED, undefined)).toMatchObject({ gate: 'host' })
    const { host } = setup()
    installBareWorkerHost(host)
    const worker = workerOf(await startBareWorker(LISTED, 'main.js', [], undefined))
    expect(await bareWorkerPaths(LISTED, undefined)).toMatchObject({ root: expect.any(String) })
    worker.ipc.end()
    await worker.exited
  })
})
