import { existsSync } from 'node:fs'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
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
    reader: undefined as Awaited<ReturnType<BareWorkerHostDeps['readerRefusal']>>,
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
      ask: async (origin) => {
        if (state.granted.has(origin)) return true
        state.order.push('consent')
        state.asked.push(origin)
        if (state.answer) state.granted.add(origin)
        return state.answer
      },
      onRevoked: (listener) => { state.revoked.push(listener); return () => undefined }
    },
    allowList: { listedKeyOf: (origin) => state.listed.get(origin) ?? null, onChange: (listener) => { state.unlisted.push(listener); return () => undefined } },
    readerRefusal: async () => { state.order.push('reader'); return state.reader },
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
    expect(no.state.order).toEqual(['route', 'runtime', 'entry', 'consent'])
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
  it('stops a listed app at the reader gate, with its reason, before the route is looked at', async () => {
    const { host, state } = setup()
    state.reader = { code: 'denied', message: 'another reader read it' }
    expect(refusalOf(await host.start(LISTED, 'main.js', [], undefined))).toEqual({ code: 'denied', gate: 'reader', message: 'another reader read it' })
    expect(await host.paths(LISTED, undefined)).toMatchObject({ code: 'denied', gate: 'reader' })
    expect(state.order).toEqual(['reader', 'reader'])
  })

  it('asks who read the files again once the pack is written, so an update that landed meanwhile starts nothing', async () => {
    const { host, state } = setup({ deps: { startProcess: async () => { throw new Error('a process was started') } } })
    const packs = state.order
    const watched = setInterval(() => { if (packs.includes('pack')) state.reader = { code: 'denied', message: 'another reader read it' } }, 0)
    try {
      expect(refusalOf(await host.start(LISTED, 'main.js', [], undefined))).toMatchObject({ gate: 'reader' })
    } finally {
      clearInterval(watched)
    }
  })

  it('does not ask who read a page on this computer', async () => {
    const { host, state } = setup()
    state.reader = { code: 'denied', message: 'another reader read it' }
    workerOf(await host.start(LOOPBACK, 'main.js', [], undefined))
    expect(state.order).not.toContain('reader')
  })

  it('stops at the route gate before the runtime is looked at', async () => {
    const { host, state } = setup()
    state.route = 'a tunnel applies'
    expect(refusalOf(await host.start(LISTED, 'main.js', [], undefined))).toEqual({ code: 'unavailable', gate: 'route', message: 'a tunnel applies' })
    expect(state.order).toEqual(['reader', 'route'])
  })

  it('stops at the runtime gate with the runtime\'s reason, before the manifest is read', async () => {
    const { host, state } = setup({ runtime: { ok: false, reason: 'mismatch', detail: 'the file differs from its pin' } })
    expect(refusalOf(await host.start(LISTED, 'main.js', [], undefined))).toMatchObject({ code: 'unavailable', gate: 'runtime', message: expect.stringContaining('mismatch') })
    expect(state.order).toEqual(['reader', 'route', 'runtime'])
  })

  it('runs route, runtime, manifest entry, the question and pack in that order', async () => {
    const { host, state } = setup()
    state.granted.delete(LOOPBACK)
    const worker = workerOf(await host.start(LOOPBACK, 'main.js', [], undefined))
    expect(state.order.slice(0, 6)).toEqual(['route', 'runtime', 'entry', 'consent', 'entry', 'pack'])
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

/** A process that never exits by itself: what a start puts in `held` while the test acts. */
function fakeProcesses () {
  const made: StartedProcess[] = []
  const stopped: StartedProcess[] = []
  const start = async (): Promise<{ ok: true, process: StartedProcess }> => {
    const exited = new Promise<{ code: null, signal: null }>(() => undefined)
    const fake: StartedProcess = { ipc: new PassThrough() as unknown as Duplex, stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), pid: 2000 + made.length, exited, kill: () => true }
    made.push(fake)
    return { ok: true, process: fake }
  }
  return { made, stopped, start, stop: async (worker: StartedProcess) => { stopped.push(worker); return { code: null, signal: null } } }
}

describe('what happens during the last waits of a start', () => {
  it.each([
    ['the grant is revoked while the process starts', 'consent', 'revoked', (state: ReturnType<typeof setup>['state']) => { state.granted.delete(LISTED); for (const listener of state.revoked) listener(LISTED) }],
    ['the key leaves the list while the process starts', 'consent', 'unlisted', (state: ReturnType<typeof setup>['state']) => { state.listed.delete(LISTED); for (const listener of state.unlisted) listener() }]
  ] as const)('stops the worker and refuses when %s', async (_what, gate, _reason, trigger) => {
    const processes = fakeProcesses()
    const made = setup({ deps: { startProcess: async () => { trigger(made.state); return await processes.start() }, stopProcess: processes.stop } })
    expect(refusalOf(await made.host.start(LISTED, 'main.js', [], undefined))).toMatchObject({ gate, code: 'denied' })
    expect(processes.stopped).toEqual(processes.made)
    expect(processes.made).toHaveLength(1)
  })

  it('reads the grant after the route, so a revocation during the route look starts no process', async () => {
    const processes = fakeProcesses()
    let looks = 0
    const made = setup({ deps: { startProcess: processes.start, routeRefusal: async () => { looks += 1; if (looks === 2) made.state.granted.delete(LISTED); return undefined } } })
    expect(refusalOf(await made.host.start(LISTED, 'main.js', [], undefined))).toMatchObject({ gate: 'consent' })
    expect(processes.made).toEqual([])
  })

  it('starts no process for a page that stopped waiting while it was being asked', async () => {
    const processes = fakeProcesses()
    const abandoned = new AbortController()
    const made = setup({ deps: { startProcess: processes.start } })
    const read = made.pack.source.read
    made.pack.source.read = async (path, max) => { abandoned.abort(); return await read(path, max) }
    expect(refusalOf(await made.host.start(LISTED, 'main.js', [], undefined, abandoned.signal))).toMatchObject({ gate: 'abandoned', code: 'unavailable' })
    expect(processes.made).toEqual([])
  })

  it('starts no process for a start that was waiting when Orivon quit, and takes no new one', async () => {
    const processes = fakeProcesses()
    let release: (() => void) | undefined
    const made = setup({ deps: { startProcess: processes.start, stopProcess: processes.stop, runtime: async () => { await new Promise<void>((resolve) => { release = resolve }); return { ok: true, path: 'x', version: 'x' } } } })
    const waiting = made.host.start(LISTED, 'main.js', [], undefined)
    await vi.waitFor(() => { expect(release).toBeDefined() })
    await made.host.stopAll('quit')
    release?.()
    expect(refusalOf(await waiting)).toMatchObject({ gate: 'host', code: 'unavailable' })
    expect(refusalOf(await made.host.start(LISTED, 'main.js', [], undefined))).toMatchObject({ gate: 'host' })
    expect(processes.made).toEqual([])
  })

  it('stops a worker whose process was starting when Orivon quit', async () => {
    const processes = fakeProcesses()
    const made = setup({ deps: { startProcess: async () => { await made.host.stopAll('quit'); return await processes.start() }, stopProcess: processes.stop } })
    expect(refusalOf(await made.host.start(LISTED, 'main.js', [], undefined))).toMatchObject({ gate: 'host' })
    expect(processes.stopped).toEqual(processes.made)
  })
})

describe('the limit with starts made together', () => {
  it('lets only LIMITS.bareWorkers of 50 starts made at once run, and frees every refused place', async () => {
    const processes = fakeProcesses()
    const made = setup({ deps: { startProcess: processes.start, stopProcess: processes.stop } })
    const answers = await Promise.all(Array.from({ length: 50 }, async () => await made.host.start(LISTED, 'main.js', [], undefined)))
    expect(answers.filter((answer) => !('gate' in answer))).toHaveLength(LIMITS.bareWorkers)
    expect(answers.filter((answer) => 'gate' in answer && answer.gate === 'limit')).toHaveLength(50 - LIMITS.bareWorkers)
    expect(processes.made).toHaveLength(LIMITS.bareWorkers)
  })

  it('frees the place of a start that a later gate refuses', async () => {
    const made = setup({ files: { 'lib.js': 'x' } })
    for (let index = 0; index < LIMITS.bareWorkers + 2; index += 1) expect(refusalOf(await made.host.start(LISTED, 'main.js', [], undefined))).toMatchObject({ gate: 'pack' })
  })
})

describe('the order of the gates for a page on this computer', () => {
  it.each([
    ['a tunnel applies', 'route', (state: ReturnType<typeof setup>['state']) => { state.route = 'a tunnel applies' }, 'main.js'],
    ['the runtime is missing', 'runtime', (state: ReturnType<typeof setup>['state']) => { state.runtime = { ok: false, reason: 'missing', detail: 'x' } }, 'main.js'],
    ['the manifest does not list the entry', 'entry', () => undefined, 'other.js']
  ] as const)('asks nothing when %s', async (_what, gate, change, entry) => {
    const made = setup()
    change(made.state)
    expect(refusalOf(await made.host.start(LOOPBACK, entry, [], undefined))).toMatchObject({ gate })
    expect(made.state.asked).toEqual([])
  })

  it('asks nothing for paths() while a tunnel applies', async () => {
    const made = setup()
    made.state.route = 'a tunnel applies'
    expect(await made.host.paths(LOOPBACK, undefined)).toMatchObject({ gate: 'route' })
    expect(made.state.asked).toEqual([])
  })

  it('asks nothing when the limit is reached', async () => {
    const processes = fakeProcesses()
    const made = setup({ deps: { startProcess: processes.start, stopProcess: processes.stop } })
    made.state.granted.add(LOOPBACK)
    for (let index = 0; index < LIMITS.bareWorkers; index += 1) workerOf(await made.host.start(LOOPBACK, 'main.js', [], undefined))
    made.state.granted.delete(LOOPBACK)
    expect(refusalOf(await made.host.start(LOOPBACK, 'main.js', [], undefined))).toMatchObject({ gate: 'limit' })
    expect(made.state.asked).toEqual([])
  })
})

describe('the folders paths() names and the packs kept', () => {
  it('makes the files folder before naming it', async () => {
    const { host } = setup()
    const answer = await host.paths(LISTED, undefined)
    expect(existsSync((answer as { root: string }).root)).toBe(true)
  })

  it('removes a dev server\'s earlier pack as soon as a new one is written, and keeps a listed app\'s for a while', async () => {
    let source = memoryPack({ 'main.js': ECHO_WORKER }).source
    const made = setup({ deps: { packSource: () => source } })
    made.state.granted.add(LOOPBACK)
    const native = (origin: string): string => join(appDataRoot(userData, origin), 'native')
    for (const origin of [LOOPBACK, LISTED]) {
      const first = workerOf(await made.host.start(origin, 'main.js', [], undefined))
      first.ipc.end()
      await first.exited
    }
    source = memoryPack({ 'main.js': `${ECHO_WORKER}\n// next build` }).source
    for (const origin of [LOOPBACK, LISTED]) {
      const next = workerOf(await made.host.start(origin, 'main.js', [], undefined))
      next.ipc.end()
      await next.exited
    }
    expect(await readdir(native(LOOPBACK))).toHaveLength(1)
    expect(await readdir(native(LISTED))).toHaveLength(2)
  })
})
