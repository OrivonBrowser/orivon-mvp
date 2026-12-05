import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import shippedCheckpoint from '../mainnet-checkpoint.json'
import { MAINNET_GENESIS_SECONDS, SECONDS_PER_SLOT } from '../checkpoint.js'
import { DEFAULT_LOAD_ORDER, setMode } from '../../../protocols/resolution/load-order.js'
import { FRESH_MS } from '../site-data-hold.js'
import { loadSubsystemGraphOnce } from './subsystem-graph.test-helpers.js'

const SWARM_ROW = 'https://swarm.orivon.eth#swarm@bzz'

/** Puts `.eth` on the integration path of the router the subsystem imported next reads: a reset registry holds a router of its own. */
const routeEth = async (): Promise<void> => { (await import('../../../protocols/tests/name-router.test-helpers.js')).routeDomains('eth') }

const SHIPPED_AT_MS = (MAINNET_GENESIS_SECONDS + shippedCheckpoint.slot * SECONDS_PER_SLOT) * 1000
const DAY_MS = 24 * 60 * 60 * 1000

const electron = vi.hoisted(() => ({ userData: '' }))
const stamps = vi.hoisted(() => ({ run: [] as Array<(details: unknown, current: { requestHeaders: Record<string, string> }) => Promise<{ requestHeaders: Record<string, string> }>> }))
const workers = vi.hoisted(() => ({ cleared: [] as unknown[], release: undefined as (() => void) | undefined }))

vi.mock('electron', () => ({
  app: { on: vi.fn(), getPath: () => electron.userData, resolveProxy: async () => 'DIRECT', commandLine: { getSwitchValue: () => '', appendSwitch: vi.fn() } },
  session: {
    defaultSession: {
      setCertificateVerifyProc: vi.fn(),
      clearStorageData: async (options: unknown) => { workers.cleared.push(options); await new Promise<void>((resolve) => { workers.release = resolve }) }
    }
  },
  utilityProcess: { fork: vi.fn() }
}))

vi.mock('../../sessions/web-request-owner.js', () => ({
  RUN_LAST: Number.MAX_SAFE_INTEGER,
  webRequestOwnerFor: () => ({
    onBeforeSendHeaders: (_order: number, _filter: unknown, _matches: unknown, run: (typeof stamps.run)[number]) => { stamps.run.push(run); return { remove: vi.fn() } },
    onBeforeRequest: () => ({ remove: vi.fn() }),
    onCompleted: () => ({ remove: vi.fn() }),
    onHeadersReceived: () => ({ remove: vi.fn() }),
    onResponseStarted: () => ({ remove: vi.fn() }),
    onBeforeRedirect: () => ({ remove: vi.fn() }),
    onErrorOccurred: () => ({ remove: vi.fn() })
  })
}))

vi.mock('../../dev/eth-resolver.js', () => ({ devEthNames: () => ({ names: [], rules: '', secureOrigins: '' }), isDevEthName: () => false }))

await loadSubsystemGraphOnce()

/** The routes as far as the stamp reads them: every session's front files its decisions on the host's own road. */
const OWN_ROAD_ROUTES = { controller: { settled: async () => {}, askRouteOf: () => ({ route: undefined }) }, hub: { isRouted: () => false, front: async () => ({ port: 1, username: 'orivon', secret: 'secret' }), profileFor: () => undefined }, defaultKind: () => 'nym' }

async function launch (ctx: object = { routes: OWN_ROAD_ROUTES }) {
  vi.resetModules()
  vi.useFakeTimers()
  vi.setSystemTime(SHIPPED_AT_MS + DAY_MS)
  const subsystem = await import('../verifier-subsystem.js')
  await routeEth()
  await subsystem.verifierSubsystem.afterReady?.(ctx as never)
  return subsystem
}

/** The front of the host's own road decided each host `content`, as a request's connection has it by the time its headers are stamped. */
async function decidedContent (...hosts: readonly string[]): Promise<void> {
  const { NAME_ROUTER } = await import('../../../protocols/name-router.js')
  for (const host of hosts) NAME_ROUTER.record(host, 'content', undefined)
}

describe("the verifier subsystem and the person's choice of where each site loads from", () => {
  beforeEach(() => {
    electron.userData = mkdtempSync(join(tmpdir(), 'orivon-verifier-choices-'))
    stamps.run.length = 0
    workers.cleared.length = 0
  })
  afterEach(() => { vi.useRealTimers() })

  it("stamps the choice for the site a request names on the requests of every session, and strips what a page set itself", async () => {
    const { loadChoices } = await launch()
    const { announceWebsiteSession } = await import('../../sessions/website-sessions.js')
    announceWebsiteSession({} as never, 'nym')
    expect(stamps.run).toHaveLength(2)
    await decidedContent('pick.eth', 'plain.eth')
    loadChoices().setFrom('https://pick.eth', SWARM_ROW)
    loadChoices().setCrossCheck('https://pick.eth', true)
    const forged = { 'X-Orivon-Load-From': 'http', 'X-Orivon-Cross-Check': '0', accept: '*/*' }
    const stamped = async (url: string, frame?: unknown): Promise<Array<Record<string, string>>> => await Promise.all(stamps.run.map(async (stamp) => (await stamp({ url, resourceType: 'subFrame', frame }, { requestHeaders: forged })).requestHeaders))
    for (const headers of await stamped('https://pick.eth/app.js')) expect(headers).toMatchObject({ 'x-orivon-load-from': SWARM_ROW, 'x-orivon-cross-check': '1' })
    // A page of the site itself, and a frame in it, are in its own partition.
    for (const headers of await stamped('https://pick.eth/frame.html', { top: { url: 'https://pick.eth/' } })) expect(headers).toMatchObject({ 'x-orivon-load-from': SWARM_ROW, 'x-orivon-cross-check': '1' })
    // A frame of another site's page follows the person's order, so that page learns nothing of what the person chose for this site.
    for (const headers of await stamped('https://pick.eth/frame.html', { top: { url: 'https://other.example/' } })) {
      expect(Object.keys(headers).filter((name) => /load-from|cross-check/i.test(name))).toEqual([])
    }
    // And a site with no choice carries neither header, though its page is on a site that has one.
    for (const headers of await stamped('https://plain.eth/', { top: { url: 'https://pick.eth/' } })) {
      expect(Object.keys(headers).filter((name) => /load-from|cross-check/i.test(name))).toEqual([])
    }
  })

  it('stamps that a site keeps data once its storage was read, and reads nothing while the http row is not On', async () => {
    const subsystem = await launch()
    const reads: string[] = []
    const keeps = new Set(['https://kept.eth'])
    const order = { current: DEFAULT_LOAD_ORDER }
    subsystem.configureVerifier({ lightClientEnabled: () => false, windows: () => [], servedFromCache: () => false, loadOrder: () => order.current, siteKeepsData: async (origin) => { reads.push(origin); return keeps.has(origin) } })
    const stamp = stamps.run[0]
    if (stamp === undefined) throw new Error('no stamp was registered')
    await decidedContent('kept.eth', 'empty.eth')
    const stamped = async (url: string): Promise<string | undefined> => (await stamp({ url, resourceType: 'mainFrame' }, { requestHeaders: { 'X-Orivon-Site-Data': '1', accept: '*/*' } })).requestHeaders['x-orivon-site-data']

    expect(await stamped('https://kept.eth/')).toBeUndefined()
    expect(reads).toEqual([])

    order.current = setMode(DEFAULT_LOAD_ORDER, 'http', 'on')
    expect(await stamped('https://kept.eth/')).toBe('1')
    expect(await stamped('https://empty.eth/')).toBeUndefined()
    expect(reads).toEqual(['https://kept.eth', 'https://empty.eth'])
    await stamped('https://kept.eth/app.js')
    expect(reads).toHaveLength(2)

    order.current = DEFAULT_LOAD_ORDER
    expect(await stamped('https://kept.eth/')).toBeUndefined()
  })

  it('reads what a site keeps on a page load only, and stamps every other request from the last answer', async () => {
    vi.useFakeTimers()
    try {
      const subsystem = await launch()
      const reads: string[] = []
      const keeps = { now: false }
      subsystem.configureVerifier({ lightClientEnabled: () => false, windows: () => [], servedFromCache: () => false, loadOrder: () => setMode(DEFAULT_LOAD_ORDER, 'http', 'on'), siteKeepsData: async (origin) => { reads.push(origin); return keeps.now } })
      const stamp = stamps.run[0]
      if (stamp === undefined) throw new Error('no stamp was registered')
      const stamped = async (url: string, resourceType: string): Promise<string | undefined> => (await stamp({ url, resourceType }, { requestHeaders: { accept: '*/*' } })).requestHeaders['x-orivon-site-data']

      await decidedContent('late.eth')
      expect(await stamped('https://late.eth/', 'mainFrame')).toBeUndefined()
      keeps.now = true
      await vi.advanceTimersByTimeAsync(FRESH_MS + 1)
      expect(await stamped('https://late.eth/app.js', 'script')).toBeUndefined()
      expect(reads).toEqual(['https://late.eth'])
      expect(await stamped('https://late.eth/', 'mainFrame')).toBe('1')
      expect(reads).toHaveLength(2)
    } finally {
      vi.useRealTimers()
    }
  })

  it('takes the site\'s service workers and their caches off at every stored change, and lets a caller wait for that', async () => {
    const { loadChoices, siteWorkersDropped } = await launch()
    await siteWorkersDropped('https://pick.eth')
    loadChoices().setFrom('https://pick.eth', SWARM_ROW)
    expect(workers.cleared).toEqual([{ origin: 'https://pick.eth', storages: ['serviceworkers', 'cachestorage'] }])
    let settled = false
    const waiting = siteWorkersDropped('https://pick.eth').then(() => { settled = true })
    await Promise.resolve()
    expect(settled).toBe(false)
    workers.release?.()
    await waiting
    loadChoices().setCrossCheck('https://pick.eth', true)
    workers.release?.()
    expect(workers.cleared).toHaveLength(2)
    // Nothing changed, so nothing is taken off; and a reset of every choice names no site to clear.
    loadChoices().setFrom('https://pick.eth', SWARM_ROW)
    loadChoices().forgetAll()
    expect(workers.cleared).toHaveLength(2)
  })

  it('leaves the service workers of an allowed app that runs where websites run, which are its own, and still takes a website\'s off', async () => {
    const { loadChoices, siteWorkersDropped } = await launch()
    const { guardWorkerScripts } = await import('../../sessions/app-workers.js')
    guardWorkerScripts('https://app.eth')
    loadChoices().setFrom('https://app.eth', SWARM_ROW)
    await siteWorkersDropped('https://app.eth')
    expect(workers.cleared).toEqual([])
    loadChoices().setFrom('https://site.eth', SWARM_ROW)
    expect(workers.cleared).toEqual([{ origin: 'https://site.eth', storages: ['serviceworkers', 'cachestorage'] }])
  })

  it('keeps no file in a private session, and keeps the choice in memory', async () => {
    const { loadChoices } = await launch({ privateSession: true })
    loadChoices().setFrom('https://pick.eth', SWARM_ROW)
    await loadChoices().flush()
    expect(loadChoices().persistent).toBe(false)
    expect(loadChoices().get('https://pick.eth').from).toBe(SWARM_ROW)
  })

  it('keeps the choice in the profile otherwise, and refuses to hand out the store before the shell is ready', async () => {
    vi.resetModules()
    const early = await import('../verifier-subsystem.js')
    await routeEth()
    expect(() => early.loadChoices()).toThrow('the verifier has not started')
    const { loadChoices } = await launch()
    expect(loadChoices().persistent).toBe(true)
  })
})
