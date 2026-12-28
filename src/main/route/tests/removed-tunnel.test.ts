// A stored choice that names a tunnel which is not there stops: it never becomes another tunnel, and never none. Each start below is a process of its own (`start`), so what a
// later start reads is what the files hold. The tunnel removed is X, the one added for something else is Y.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { InstalledTunnel, ThirdPartyTunnels } from '../third-party-tunnels.js'
import type { TunnelKind } from '../route-state.js'

const SITE = 'https://kept.example'
const X = 'integration:https://x.example#tunnel'
const Y = 'integration:https://y.example#tunnel'
const NYM = 'integration:https://nym.orivon.eth#nym'

const cleanups: Array<() => Promise<void> | void> = []
afterEach(async () => { for (const cleanup of cleanups.splice(0).reverse()) await cleanup() })

type Row = readonly [principal: string, state: 'on' | 'idle' | 'off']

/** What the registry's file of `folder` lists from now on. */
function listed (folder: string, ...rows: Row[]): void {
  mkdirSync(join(folder, 'integrations'), { recursive: true })
  writeFileSync(join(folder, 'integrations', 'installed.json'), JSON.stringify({ version: 1, entries: rows.map(([principal, state]) => ({ type: 'tunnel', state, principal })) }))
}

/** A profile an earlier build wrote, with a website on the tunnel it kept under the shared key. */
function profile (...rows: Row[]): string {
  const folder = mkdtempSync(join(tmpdir(), 'orivon-removed-tunnel-'))
  cleanups.push(() => { rmSync(folder, { recursive: true, force: true }) })
  writeFileSync(join(folder, 'routes.json'), JSON.stringify({ version: 1, profiles: 1, kinds: 1, origins: [SITE], via: { [SITE]: 'integration' }, off: [], apart: [], apartProxy: [], apartIntegration: [SITE], apartDirect: [] }))
  listed(folder, ...rows)
  return folder
}

const recordOf = (folder: string): unknown => (JSON.parse(readFileSync(join(folder, 'routes.json'), 'utf8')) as { tunnels?: unknown }).tunnels

/** A start of the browser on `folder`, with nothing of an earlier start in memory; `kind` and `everywhere` are the saved settings. */
async function start (folder: string, on: readonly string[], kind: TunnelKind = 'nym', everywhere = false) {
  vi.resetModules()
  const { RouteStore } = await import('../route-store.js')
  const { createRouteService } = await import('../route-service.js')
  const { tunnelKeyOf } = await import('../tunnel-keys.js')
  const store = new RouteStore(join(folder, 'routes.json'))
  store.entries()
  const asked: string[] = []
  const listeners = new Set<() => void>()
  let now = on
  const source: ThirdPartyTunnels = {
    on: () => now.map((principal): InstalledTunnel => ({ principal, name: principal, key: tunnelKeyOf(principal) })),
    endpoint: async (principal) => { asked.push(principal); return { port: 1, secret: 'run-secret' } },
    onChange: (listener) => { listeners.add(listener); return () => { listeners.delete(listener) } }
  }
  const routes = createRouteService({
    store, savedProxy: '127.0.0.1:9050', savedKind: kind, savedEverywhere: everywhere, isolationSecret: new Uint8Array(32).fill(7),
    electron: { isApp: () => false, broker: () => undefined, sessionFor: () => ({ setProxy: async () => {}, closeAllConnections: async () => {} }), embedPartition: (origin) => `embed:${origin}`, allContents: () => [], onContentsCreated: () => {}, onLogin: () => {} }
  })
  cleanups.push(async () => { await routes.hub.dispose() })
  routes.followThirdPartyTunnels(source)
  return {
    routes,
    store,
    asked,
    keyOf: tunnelKeyOf,
    set: (...next: string[]) => { now = next; for (const listener of [...listeners]) listener() },
    /** Opens a connection as the website, and answers how it was refused: the server it is given listens nowhere. */
    connect: async (origin = SITE) => await routes.hub.routeFor(origin)?.provider.connect('far.example', 443, new AbortController().signal).then(() => 'open', (error: { code?: string }) => error.code)
  }
}

describe('what was kept under the shared key of a tunnel that is gone', () => {
  it('goes to no tunnel added later, at this start or at any after it, and never direct', async () => {
    const folder = profile()
    const first = await start(folder, [])
    first.set(Y)

    expect(first.routes.hub.kindOf(SITE)).toBe('integration')
    expect(first.routes.targetOf('integration'), 'nothing carries it').toBeUndefined()
    expect(await first.connect()).toBe('unreachable')
    expect(first.asked, 'Y is never asked for the website').toEqual([])
    expect(first.keyOf(Y), 'Y has a key of its own').toMatch(/^t-[0-9a-f]{16}$/)
    expect(recordOf(folder)).toEqual({ integration: 'integration:none' })

    listed(folder, [Y, 'on'])
    const later = await start(folder, [Y])
    expect(later.routes.targetOf('integration')).toBeUndefined()
    expect(await later.connect()).toBe('unreachable')
    expect(later.asked).toEqual([])
    expect(recordOf(folder)).toEqual({ integration: 'integration:none' })
  })

  it('stops the whole browser that was on it, and the nodes that follow it, though another tunnel is on', async () => {
    const folder = profile()
    const run = await start(folder, [Y], 'integration', true)

    expect(run.routes.defaultKind()).toBe('integration')
    expect(run.routes.proxy()).toBeUndefined()
    expect(run.routes.activeTunnel()).toBeUndefined()
    await expect(run.routes.nodeEndpoint('ipfs')).rejects.toThrow()
    expect(await run.connect('https://no-choice.example')).toBe('unreachable')
    expect(run.asked).toEqual([])
  })

  it('stays refused where a file says there was nothing to record', async () => {
    const folder = profile()
    writeFileSync(join(folder, 'routes.json'), JSON.stringify({ ...JSON.parse(readFileSync(join(folder, 'routes.json'), 'utf8')) as object, tunnels: {} }))
    const run = await start(folder, [Y])

    expect(run.routes.targetOf('integration')).toBeUndefined()
    expect(await run.connect()).toBe('unreachable')
    expect(recordOf(folder)).toEqual({})
  })
})

describe('a tunnel that is removed and added again', () => {
  it('has its own websites back, and none that another tunnel carries', async () => {
    const folder = profile([X, 'on'])
    const before = await start(folder, [X])
    expect(recordOf(folder)).toEqual({ integration: X })
    before.set(X, Y)
    before.store.setEntry('https://other.example', before.keyOf(Y))
    before.set(Y)
    expect(await before.connect()).toBe('unreachable')
    expect(before.asked, 'X is gone, and Y is not asked in its place').toEqual([])

    listed(folder, [Y, 'on'])
    const between = await start(folder, [Y])
    expect(between.routes.targetOf('integration')).toBeUndefined()

    between.set(Y, X)
    await between.connect()
    expect(between.asked).toEqual([X])
    await between.connect('https://other.example')
    expect(between.asked).toEqual([X, Y])
  })
})

describe('the tunnel the shared key is recorded for', () => {
  it('is the one a person added, never the one the build carries, though that one is listed first', async () => {
    const folder = profile([NYM, 'on'], [X, 'on'])
    await start(folder, [NYM, X])
    expect(recordOf(folder)).toEqual({ integration: X })

    const alone = profile([NYM, 'on'])
    const run = await start(alone, [NYM])
    expect(recordOf(alone)).toEqual({ integration: 'integration:none' })
    expect(await run.connect()).toBe('unreachable')
    expect(run.asked).toEqual([])
  })

  it('is none where several of the person\'s are on, since the file does not say which one was meant', async () => {
    const folder = profile([X, 'on'], [Y, 'on'])
    const run = await start(folder, [X, Y])
    expect(recordOf(folder)).toEqual({ integration: 'integration:none' })
    expect(await run.connect()).toBe('unreachable')
    expect(run.asked).toEqual([])
  })
})
