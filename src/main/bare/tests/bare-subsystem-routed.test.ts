// A website in a tab on a tunnel is routed though it has no tunnel of its own: its native worker, which dials by itself,
// must not start, and one already running ends when a tab takes the website to a tunnel.
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPageTracker } from '../../children/page-tracker.js'
import type { SubsystemContext } from '../../registry.js'
import { setSystemProxyProbe } from '../../route/system-proxy.js'
import { setTabTunnelSource, tabRoutesMoved } from '../../route/tab-tunnel.js'
import { createBareSubsystem } from '../bare-subsystem.js'
import type { BareLaneParts } from '../bare-subsystem.js'
import { startBareWorker } from '../worker-host.js'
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

let userData: string
/** The tunnel of the tab that shows the website: the hub does not know it, since it is no route of the website's own. */
let tabTunnel: string | undefined
let subsystem: ReturnType<typeof createBareSubsystem>
beforeEach(async () => {
  tabTunnel = undefined
  setTabTunnelSource({ choiceOfContents: () => undefined, choiceOfPage: () => undefined, isInTab: () => true, kindShowing: (origin) => origin === LOOPBACK ? tabTunnel : undefined, choiceShowing: () => undefined })
  userData = await mkdtemp(join(tmpdir(), 'orivon-bare-routed-'))
  shared.tracker = createPageTracker()
  ;(shared.tracker as ReturnType<typeof createPageTracker>).recordPageOpened(LOOPBACK)
  const pack = memoryPack({ 'main.js': ECHO_WORKER })
  shared.served = new Map([...pack.files].map(([path, bytes]) => [`/pack/${path}`, bytes]))
  setSystemProxyProbe(async () => 'DIRECT')
  subsystem = createBareSubsystem(() => ({
    allowList: { listedKeyOf: () => null, onChange: () => () => undefined, status: () => ({ state: 'fresh', readAt: 1, keys: 0, lastError: null }), start: () => {}, stop: () => {} },
    consent: { granted: () => true, ask: async () => true, onRevoked: () => () => undefined },
    runtime: { resolve: async () => ({ ok: true as const, path: process.execPath, version: 'test' }), status: async () => ({ state: 'ready', version: 'test', detail: '' }) },
    limits: { barePackMaxFiles: 100, barePackMaxBytes: 1_000_000, bareStopGraceMs: 400, bareWorkers: 8 },
    readerRefusal: async () => undefined
  } as unknown as BareLaneParts))
  await subsystem.afterReady?.({
    app: { getPath: () => userData },
    routes: { hub: { isRouted: () => false, routeFor: () => undefined, onChange: () => () => undefined }, everywhere: () => false },
    broker: { app: { manifest: async () => ({ capabilities: { bare: { worker: { pack: 'pack/', entries: ['main.js'] } } } }) }, bare: { counts: () => ({ held: 0, exitedAwaitingPage: 0 }) } }
  } as unknown as SubsystemContext)
})
afterEach(async () => {
  await subsystem.beforeQuit?.()
  setSystemProxyProbe(undefined)
  setTabTunnelSource(undefined)
  await rm(userData, { recursive: true, force: true })
})

describe('a Bare worker for a website a tab takes through a tunnel', () => {
  it('does not start while a tab shows the website on a tunnel, and says what it says of a routed site', async () => {
    tabTunnel = 'socks5'
    expect(await startBareWorker(LOOPBACK, 'main.js', [], undefined)).toMatchObject({ code: 'unavailable', gate: 'route', message: expect.stringContaining('this app goes through a tunnel') })
  })

  it('is ended, for the route, when a tab takes its website to a tunnel', async () => {
    const worker = await startBareWorker(LOOPBACK, 'main.js', [], undefined)
    if ('gate' in worker) throw new Error(`${worker.gate}: ${worker.message}`)
    tabTunnel = 'socks5'
    tabRoutesMoved()
    await expect.poll(() => worker.stopReason(), { timeout: 3_000 }).toBe('route')
    await worker.exited
  })
})
