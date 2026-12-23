import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPageTracker } from '../../children/page-tracker.js'
import type { SubsystemContext } from '../../registry.js'
import { setSystemProxyProbe } from '../../route/system-proxy.js'
import { currentBareWorkers } from '../bare-report.js'
import { createBareSubsystem } from '../bare-subsystem.js'
import type { BareLaneParts } from '../bare-subsystem.js'
import { startBareWorker } from '../worker-host.js'
import type { BareRefusal, BareProcess } from '../worker-host.js'
import { ECHO_WORKER, memoryPack } from './pack-fixtures.js'

const shared = vi.hoisted(() => ({ tracker: undefined as unknown, served: new Map<string, Uint8Array>() }))
vi.mock('../../children/children-subsystem.js', () => ({ sharedPageTracker: () => shared.tracker }))
vi.mock('electron', () => ({
  net: { fetch: async (url: string) => {
    const bytes = shared.served.get(new URL(url).pathname)
    return bytes === undefined ? new Response(null, { status: 404 }) : new Response(bytes.slice().buffer as ArrayBuffer)
  } }
}))

const LOOPBACK = 'http://127.0.0.1:5173'
const LISTED = 'https://k51qzi5uqu5dlisted.ipns.orivon'

let userData: string
beforeEach(async () => {
  userData = await mkdtemp(join(tmpdir(), 'orivon-bare-subsystem-'))
  shared.tracker = createPageTracker()
  ;(shared.tracker as ReturnType<typeof createPageTracker>).recordPageOpened(LOOPBACK)
  const pack = memoryPack({ 'main.js': ECHO_WORKER })
  shared.served = new Map([...pack.files].map(([path, bytes]) => [`/pack/${path}`, bytes]))
  setSystemProxyProbe(async () => 'DIRECT')
})
afterEach(async () => {
  setSystemProxyProbe(undefined)
  await rm(userData, { recursive: true, force: true })
})

function parts (changes: Partial<BareLaneParts> = {}): BareLaneParts & { started: boolean, stopped: boolean } {
  const made = {
    started: false,
    stopped: false,
    allowList: { listedKeyOf: () => null, onChange: () => () => undefined, status: () => ({ state: 'fresh', readAt: 1_000, keys: 2, lastError: null }), start: () => { made.started = true }, stop: () => { made.stopped = true } },
    consent: { granted: () => true, ask: async () => true, onRevoked: () => () => undefined },
    runtime: { resolve: async () => ({ ok: true as const, path: process.execPath, version: 'test' }), status: async () => ({ state: 'ready', version: 'test', detail: '' }) },
    limits: { barePackMaxFiles: 100, barePackMaxBytes: 1_000_000, bareStopGraceMs: 400, bareWorkers: 8 },
    readerRefusal: async () => undefined,
    ...changes
  }
  return made
}

function context (changes: Record<string, unknown> = {}): SubsystemContext {
  return {
    app: { getPath: () => userData },
    routes: { hub: { routeFor: () => undefined, onChange: () => () => undefined }, everywhere: () => false },
    broker: { app: { manifest: async () => ({ capabilities: { bare: { worker: { pack: 'pack/', entries: ['main.js'] } } } }) }, bare: { counts: () => ({ held: 3, exitedAwaitingPage: 1 }) } },
    ...changes
  } as unknown as SubsystemContext
}

const asRefusal = (answer: BareProcess | BareRefusal): BareRefusal => {
  if ('gate' in answer) return answer
  throw new Error('the worker started')
}

describe('the Bare worker subsystem', () => {
  it('starts the allow-list, serves the three functions the broker calls, and reports its state', async () => {
    const lane = parts()
    const subsystem = createBareSubsystem(() => lane)
    await subsystem.afterReady?.(context())
    expect(lane.started).toBe(true)
    const worker = await startBareWorker(LOOPBACK, 'main.js', ['x'], undefined)
    if ('gate' in worker) throw new Error(`${worker.gate}: ${worker.message}`)
    expect(await currentBareWorkers()).toMatchObject({ state: 'running', workers: [{ kind: 'loopback', entry: 'main.js', pid: worker.pid }], runtime: { state: 'ready', version: 'test' }, allowList: { state: 'fresh', keys: 2 }, handles: { held: 3, exitedAwaitingPage: 1 } })
    await subsystem.beforeQuit?.()
    expect(await worker.exited).toEqual({ code: 0, signal: null })
    expect(worker.stopReason()).toBe('quit')
    expect(lane.stopped).toBe(true)
    expect(asRefusal(await startBareWorker(LOOPBACK, 'main.js', [], undefined))).toMatchObject({ gate: 'host' })
    expect((await currentBareWorkers()).state).toBe('not-started')
  })

  it('refuses at the route gate when the whole browser is on a tunnel, and when a proxy applies', async () => {
    const subsystem = createBareSubsystem(() => parts())
    await subsystem.afterReady?.(context({ routes: { hub: { routeFor: () => undefined, onChange: () => () => undefined }, everywhere: () => true } }))
    expect(asRefusal(await startBareWorker(LOOPBACK, 'main.js', [], undefined))).toMatchObject({ code: 'unavailable', gate: 'route' })
    await subsystem.beforeQuit?.()
    const other = createBareSubsystem(() => parts())
    await other.afterReady?.(context())
    setSystemProxyProbe(async () => 'PROXY 10.0.0.1:3128')
    expect(asRefusal(await startBareWorker(LOOPBACK, 'main.js', [], undefined))).toMatchObject({ gate: 'route', message: expect.stringContaining('a proxy applies') })
    await other.beforeQuit?.()
  })

  it('reads an installed app\'s pack from the bundle the loader holds, which a key with no install does not have', async () => {
    const lane = parts({ allowList: { ...parts().allowList, listedKeyOf: (origin) => origin === LISTED ? 'k51qzi5uqu5dlisted' : null } })
    const subsystem = createBareSubsystem(() => lane)
    await subsystem.afterReady?.(context())
    expect(asRefusal(await startBareWorker(LISTED, 'main.js', [], undefined))).toMatchObject({ code: 'invalid', gate: 'pack', message: expect.stringContaining('do not hold') })
    await subsystem.beforeQuit?.()
  })

  it('does not start without the page tracker, so no worker can outlive its pages', async () => {
    shared.tracker = undefined
    expect(() => createBareSubsystem(() => parts()).afterReady?.(context())).toThrow('page tracker')
  })

  it('answers the host gate when the manifest cannot be read', async () => {
    const subsystem = createBareSubsystem(() => parts())
    await subsystem.afterReady?.(context({ broker: { app: { manifest: async () => { throw new Error('not registered') } }, bare: { counts: () => ({ held: 0, exitedAwaitingPage: 0 }) } } }))
    expect(asRefusal(await startBareWorker(LOOPBACK, 'main.js', [], undefined))).toMatchObject({ code: 'invalid', gate: 'entry' })
    await subsystem.beforeQuit?.()
  })
})
