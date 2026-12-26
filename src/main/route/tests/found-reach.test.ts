// An app's third-party reach (`loader/electron/serve.ts`) over the real chain main gives it: the record of found domains, the judgement of `found-domain-fence.ts` over the route the hub says the app
// is on, the question T20 puts to the system's proxy, and the dial. A name under a found domain is looked up by its carrier alone, so a reach that is not on that carrier fails as a name no resolver
// holds does, with the name shown to no script of the system's proxy, no route asked and no lookup on this computer. Only the app's route, the proxy's answer and the grant are stubs; the lookups the
// dial would make are watched on Node's resolver.

import dns from 'node:dns'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Broker } from '../../../broker/broker-contracts.js'
import { createReachProxyCheck } from '../../../broker/capabilities/reach-proxy.js'
import type { RouteProvider } from '../../../broker/route/provider.js'
import type { Grant } from '../../../contracts/index.js'
import { setReachFoundNames, setReachRoute } from '../../../loader/electron/reach-route.js'
import { reachOnlyHandlerFor } from '../../../loader/electron/serve.js'
import type { FoundNameJudge } from '../found-domain-fence.js'
import { foundNameJudge } from '../found-domain-reading.js'
import { foundDomainsSubsystem } from '../tunnel-domains-subsystem.js'
import type { RouteService } from '../route-service.js'
import type { TunnelKind } from '../route-state.js'
import { setSystemProxyProbe, systemProxyForApp } from '../system-proxy.js'

const APP = 'https://app.example'
const PRINCIPAL = 'integration:https://tunnel.example/'
const PLACEHOLDER = '192.0.2.1'
const PROXY = '127.0.0.1:9050'

interface World {
  kind: TunnelKind | undefined
  /** The tunnel of a tab that shows the website, which its script's sockets take over its own. */
  tab: TunnelKind | undefined
  principal: string | undefined
  /** The hosts the system's proxy was asked about. */
  proxyAsked: string[]
  /** The names the app's route was asked to open. */
  routeAsked: string[]
  /** The names Node's resolver was asked for. */
  lookups: string[]
  /** Where an integration's own host leaves, when the hub puts it elsewhere than its site: a network node's. */
  hostKind?: { readonly on: TunnelKind | undefined }
  /** What the system's proxy answers. */
  proxy: string
}

const world: World = { kind: undefined, tab: undefined, principal: PRINCIPAL, proxyAsked: [], routeAsked: [], lookups: [], proxy: 'DIRECT' }

const record = (domain: string, carrier: object, state = 'on'): object => ({ domain, carrier, foundAt: 1, state })
const viaProxy = (domain: string, state = 'on'): object => record(domain, { kind: 'socks5', address: PROXY }, state)
const viaTunnel = (domain: string): object => record(domain, { kind: 'integration', principal: PRINCIPAL })

/** Opens the record with `found`, puts the app on no route, and wires the reach as main does. */
async function start (...found: object[]): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'found-reach-'))
  writeFileSync(join(dir, 'found-domains.json'), JSON.stringify({ version: 1, found }))
  await foundDomainsSubsystem.afterReady?.({ app: { getPath: () => dir }, privateSession: false, integrations: undefined } as never)
  Object.assign(world, { kind: undefined, tab: undefined, principal: PRINCIPAL, proxyAsked: [], routeAsked: [], lookups: [], proxy: 'DIRECT', hostKind: undefined })
  const original = dns.lookup
  vi.spyOn(dns, 'lookup').mockImplementation(((host: string, ...rest: unknown[]) => { world.lookups.push(host); return (original as (...args: unknown[]) => unknown)(host, ...rest) }) as typeof dns.lookup)
  const provider: RouteProvider = { connect: async (host, port) => { world.routeAsked.push(`${host}:${String(port)}`); throw new Error('the route had nothing to answer') } }
  const route = (): { provider: RouteProvider } | undefined => world.kind === undefined ? undefined : { provider }
  setReachRoute(route)
  setSystemProxyProbe(async (url) => { world.proxyAsked.push(new URL(url).hostname); return world.proxy })
  const routes = { hub: { kindOf: () => world.kind, socketKindOf: () => world.tab ?? world.kind, hostKindOf: () => world.hostKind === undefined ? world.kind : world.hostKind.on }, tunnelSupplier: (kind: TunnelKind) => kind === 'integration' ? world.principal : undefined } as unknown as Pick<RouteService, 'hub' | 'tunnelSupplier'>
  names = foundNameJudge(routes, { log: () => {} })
  setReachFoundNames(names)
  proxyCheck = createReachProxyCheck({ routeFor: route, proxyConfigured: async (url) => (await systemProxyForApp(url)) !== 'DIRECT' })
}

let names: FoundNameJudge
let proxyCheck: (origin: string, host: string, port: number) => Promise<boolean>

function brokerFor (host: string): Broker {
  const grant: Grant = { id: 'g1', origin: APP, capability: 'https.connect', patterns: [`${host}:443`], grantedAt: 0 }
  return { app: { grants: vi.fn(async () => [grant]), socketAllowanceSync: () => 4, reachBypassesProxy: proxyCheck } } as unknown as Broker
}

/** What the page is answered for a request to `host`, which the app is granted. */
async function reach (host: string): Promise<{ status: number, body: string }> {
  const response = await reachOnlyHandlerFor(brokerFor(host), APP)(new Request(`https://${host}/`))
  return { status: response.status, body: await response.text() }
}

const NOT_RESOLVED = (host: string): { status: number, body: string } => ({ status: 404, body: `Orivon: reaching the granted host failed: getaddrinfo ENOTFOUND ${host}` })
const ROUTE_HAD_NOTHING = 'Orivon: reaching the granted host failed: the route had nothing to answer'

afterEach(async () => {
  vi.restoreAllMocks()
  setReachRoute(() => undefined)
  setReachFoundNames(undefined)
  setSystemProxyProbe(undefined)
  await foundDomainsSubsystem.beforeQuit?.()
})

describe('an app\'s reach to a name under a domain found for the person\'s proxy', () => {
  it('is refused, as a name no resolver holds, when the app is on no route: the system\'s proxy is not shown the name, no route is asked and nothing is looked up', async () => {
    await start(viaProxy('.tunnelled'))

    expect(await reach('shop.tunnelled')).toEqual(NOT_RESOLVED('shop.tunnelled'))
    expect(world).toMatchObject({ proxyAsked: [PLACEHOLDER], routeAsked: [], lookups: [] })
  })

  it('is answered as any other name is while a proxy of the system applies: by that refusal, and the name shown to no script', async () => {
    await start(viaProxy('.tunnelled'))
    world.proxy = 'PROXY corp.example:3128'

    const found = await reach('shop.tunnelled')
    const other = await reach('shop.example')

    expect(found).toEqual(other)
    expect(found.body).toContain('a system proxy is configured')
    expect(world.proxyAsked).toEqual([PLACEHOLDER, 'shop.example'])
    expect(world).toMatchObject({ routeAsked: [], lookups: [] })
  })

  it('goes by name to the proxy when the app is routed through it, and nothing is looked up here', async () => {
    await start(viaProxy('.tunnelled'))
    world.kind = 'socks5'

    expect((await reach('shop.tunnelled')).body).toBe(ROUTE_HAD_NOTHING)
    expect(world).toMatchObject({ proxyAsked: [], routeAsked: ['shop.tunnelled:443'], lookups: [] })
  })

  it.each<TunnelKind>(['nym', 'integration'])('is refused when the app is routed another way (%s), and that route is asked nothing', async (kind) => {
    await start(viaProxy('.tunnelled'))
    world.kind = kind

    expect(await reach('shop.tunnelled')).toEqual(NOT_RESOLVED('shop.tunnelled'))
    expect(world).toMatchObject({ proxyAsked: [], routeAsked: [], lookups: [] })
  })

  it.each<TunnelKind | undefined>([undefined, 'socks5', 'nym', 'integration'])('is refused when the domain is switched off, whatever the app is on (%s)', async (kind) => {
    await start(viaProxy('.tunnelled', 'off'))
    world.kind = kind

    expect(await reach('shop.tunnelled')).toEqual(NOT_RESOLVED('shop.tunnelled'))
    expect(world).toMatchObject({ routeAsked: [], lookups: [] })
  })
})

describe('an app\'s reach to a name under a domain found for a tunnel integration', () => {
  it('goes by name through the tunnel integration while it is the active one, and not through any other route', async () => {
    await start(viaTunnel('.hidden'))
    world.kind = 'integration'
    expect((await reach('shop.hidden')).body).toBe(ROUTE_HAD_NOTHING)
    expect(world.routeAsked).toEqual(['shop.hidden:443'])

    world.routeAsked = []
    for (const kind of ['socks5', 'nym', undefined] as const) {
      world.kind = kind
      expect(await reach('shop.hidden'), String(kind)).toEqual(NOT_RESOLVED('shop.hidden'))
    }
    world.kind = 'integration'
    world.principal = 'integration:https://other.example/'
    expect(await reach('shop.hidden'), 'another integration is active').toEqual(NOT_RESOLVED('shop.hidden'))
    world.principal = undefined
    expect(await reach('shop.hidden'), 'none is active').toEqual(NOT_RESOLVED('shop.hidden'))
    expect(world).toMatchObject({ routeAsked: [], lookups: [] })
    expect(world.proxyAsked.every((host) => host === PLACEHOLDER)).toBe(true)
  })

  it('is told apart from a domain found for the proxy: an app on the proxy is refused the one and carries the other', async () => {
    await start(viaProxy('.tunnelled'), viaTunnel('.hidden'))
    world.kind = 'socks5'

    expect(await reach('shop.hidden')).toEqual(NOT_RESOLVED('shop.hidden'))
    expect((await reach('shop.tunnelled')).body).toBe(ROUTE_HAD_NOTHING)
    expect(world.routeAsked).toEqual(['shop.tunnelled:443'])
  })
})

describe('an app\'s reach to a name under no found domain', () => {
  it('is put to the system\'s proxy by its name as before, and goes to the route the app is on', async () => {
    await start(viaProxy('.tunnelled'))
    world.proxy = 'PROXY corp.example:3128'

    expect((await reach('shop.example')).body).toContain('a system proxy is configured')
    expect(world.proxyAsked).toEqual(['shop.example'])

    world.kind = 'nym'
    expect((await reach('shop.example')).body).toBe(ROUTE_HAD_NOTHING)
    expect(world.routeAsked).toEqual(['shop.example:443'])
  })

  it('is the same before the record is open: nothing is found then', async () => {
    await start()
    world.proxy = 'PROXY corp.example:3128'

    expect((await reach('shop.tunnelled')).body).toContain('a system proxy is configured')
    expect(world.proxyAsked).toEqual(['shop.tunnelled'])
  })
})

describe('a name the script of a website opens while a tab with a tunnel shows it', () => {
  it('is judged by the tunnel of the tab, not by the website\'s own, and an integration\'s by where its host leaves', async () => {
    await start(viaProxy('.tunnelled'))
    world.tab = 'socks5'
    expect(names.refuses(APP, 'shop.tunnelled')).toBe(false)
    expect(names.refuses(`integration:${APP}#reader`, 'shop.tunnelled')).toBe(true)

    world.kind = 'socks5'
    world.tab = 'integration'
    expect(names.refuses(APP, 'shop.tunnelled')).toBe(true)
    expect(names.refuses(`integration:${APP}#reader`, 'shop.tunnelled')).toBe(false)
  })
})

describe('a name a network node opens under a found domain', () => {
  const NODE = `integration:${APP}#node`

  it('is judged by the tunnel the node really leaves by, not by its site\'s own', async () => {
    await start(viaProxy('.tunnelled'), viaTunnel('.hidden'))
    world.kind = 'socks5'
    world.hostKind = { on: 'integration' }
    expect(names.refuses(NODE, 'shop.tunnelled'), 'the node is not on the person\'s proxy').toBe(true)
    expect(names.refuses(NODE, 'shop.hidden')).toBe(false)

    world.hostKind = { on: undefined }
    expect(names.refuses(NODE, 'shop.tunnelled'), 'the node goes directly').toBe(true)
    expect(names.refuses(NODE, 'shop.example')).toBe(false)
  })
})
