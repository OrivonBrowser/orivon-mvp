import { afterEach, describe, expect, it } from 'vitest'
import { ADDRESSES } from '../../../protocols/address.js'
import type { SchemeClaim } from '../../../protocols/scheme-claims.js'
import type { SchemeRowSource } from '../../../protocols/verifier-host/scheme-row-source.js'
import { chosenRowsFor } from '../site-uses.js'
import { nodeOnlyBy, tunnelFor, viewSources } from '../site-info-tunnel.js'
import type { Routes } from '../site-info-tunnel.js'
import { thirdPartyTunnelView } from '../site-info.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { NYM_ENTRY, TOR_ENTRY, TOR_KEY, TOR_PRINCIPAL, tunnelEntry } from './tunnel-fixtures.test-helpers.js'

const SITE = 'https://news.example'
const TOR = { principal: TOR_PRINCIPAL, name: 'Tor' }

interface Options {
  installed?: readonly IntegrationEntry[]
  via?: string
  entry?: string
  blocked?: Partial<Record<string, 'not-cached'>>
  defaultKind?: string
}

function routesFor (options: Options = {}): { readonly routes: Routes, readonly asked: string[] } {
  const asked: string[] = []
  const routes = {
    hub: { kindOf: () => options.via, unreadable: () => false, isEverywhere: () => false, profileFor: () => undefined },
    store: { stateOf: () => options.entry, entries: () => [] },
    defaultKind: () => options.defaultKind ?? 'nym',
    targetOf: () => ({ host: '127.0.0.1', port: 9050 }),
    routeSwitch: {
      blockedFor: (_origin: string, kind: string) => { asked.push(kind); return options.blocked?.[kind] },
      noticeFor: (_origin: string, kind: string | null) => kind === null ? undefined : TOR_KEY
    }
  } as unknown as Routes
  return { routes, asked }
}

const sourcesFor = (routes: Routes, installed: readonly IntegrationEntry[] = []) => ({ routes, views: { routes, entries: () => [NYM_ENTRY, ...installed] } })

const tunnelOf = (options: Options, isCachedApp = false) => {
  const { routes, asked } = routesFor(options)
  return { tunnel: tunnelFor({ ...sourcesFor(routes, options.installed), isCachedApp: () => isCachedApp, proxyAddress: () => '', proxyTabs: () => 0 }, SITE), asked }
}

const listed = (options: Options) => tunnelOf(options).tunnel?.tunnels.map((view) => view.key)

describe('the tunnel integration as a third tunnel of a site', () => {
  it('is offered with its name and the site it came from while it is on, and asked about like the other two', () => {
    const { tunnel, asked } = tunnelOf({ installed: [TOR_ENTRY], via: TOR_KEY, entry: TOR_KEY, defaultKind: TOR_KEY })
    expect(tunnel).toMatchObject({ via: TOR_KEY, following: false, defaultKind: TOR_KEY })
    expect(tunnel?.tunnels[2]).toMatchObject({ key: TOR_KEY, name: 'Tor', from: 'https://tor.example', state: 'idle' })
    expect(asked).toEqual(['socks5', 'nym', TOR_KEY])
  })

  it('is not offered, and not asked about, while none is on: a private window that does not allow it, or one held to Nym, has none', () => {
    const { tunnel, asked } = tunnelOf({ via: 'nym' })
    expect(tunnel?.tunnels.map((view) => view.key)).toEqual(['socks5', 'nym'])
    expect(asked).toEqual(['socks5', 'nym'])
  })

  it('asks the storage notice first for the profile of the installed tunnel, and says an app\'s files must be held here', () => {
    expect(tunnelOf({ installed: [TOR_ENTRY], via: 'nym', entry: 'nym' }).tunnel?.notices).toMatchObject({ [TOR_KEY]: TOR_KEY, socks5: TOR_KEY })
    expect(tunnelOf({ installed: [TOR_ENTRY], blocked: { [TOR_KEY]: 'not-cached' } }, true).tunnel?.blocked).toEqual({ [TOR_KEY]: 'not-kept' })
  })

  it('shows a site whose tunnel is gone as stopped on it, names it, offers another, and says nothing of it to any other site', () => {
    tunnelOf({ installed: [TOR_ENTRY] })
    const gone = tunnelOf({ via: TOR_KEY, entry: TOR_KEY }).tunnel
    expect(gone?.via).toBe(TOR_KEY)
    expect(gone?.blocked).toEqual({ [TOR_KEY]: 'missing' })
    expect(gone?.tunnels[2]).toMatchObject({ key: TOR_KEY, name: 'Tor', state: 'missing', reason: 'Tor is not available, so nothing is sent through it. Pick another tunnel.' })
    expect(gone?.tunnels.slice(0, 2).map((view) => view.state), 'another can be picked').toEqual(['idle', 'idle'])
    expect(listed({ via: 'nym', entry: 'nym' }), 'a site that chose another tunnel').toEqual(['socks5', 'nym'])
    expect(listed({ via: 'nym' }), 'a site that follows the default').toEqual(['socks5', 'nym'])
    expect(tunnelOf({ installed: [TOR_ENTRY], via: TOR_KEY, entry: TOR_KEY }).tunnel?.blocked, 'once it is on again').toEqual({})
  })

  it('never shows a site whose tunnel is gone as on another one, whatever the default is', () => {
    expect(tunnelOf({ via: TOR_KEY, entry: TOR_KEY, defaultKind: 'socks5' }).tunnel?.via).toBe(TOR_KEY)
  })

  it('says a tunnel that was switched off and not removed is off, by its name', () => {
    const tunnel = tunnelOf({ installed: [tunnelEntry(TOR_PRINCIPAL, 'Tor', 'off')], via: TOR_KEY, entry: TOR_KEY }).tunnel
    expect(tunnel?.blocked).toEqual({ [TOR_KEY]: 'off' })
    expect(tunnel?.tunnels[2]).toMatchObject({ name: 'Tor', state: 'off' })
  })
})

describe('how a page names the tunnel integration', () => {
  it('reads its name and the origin of the site it came from, and nothing for a principal that is not an integration\'s', () => {
    expect(thirdPartyTunnelView(TOR)).toEqual({ name: 'Tor', origin: 'https://tor.example' })
    expect(thirdPartyTunnelView({ principal: 'https://tor.example', name: 'Tor' })).toBeUndefined()
    expect(thirdPartyTunnelView(undefined)).toBeUndefined()
  })

  it('is the name the Uses page reads for the tunnel a site goes through', () => {
    expect(chosenRowsFor({ via: TOR_KEY, following: false, tunnels: [{ key: TOR_KEY, name: 'Tor' }] }, false)).toEqual([{ id: 'tunnel', label: 'Tunnel', value: 'Tor', page: 'tunnels' }])
    expect(chosenRowsFor({ via: TOR_KEY, following: true, tunnels: [{ key: TOR_KEY, name: 'Tor' }] }, false)[0]?.value).toBe('Tor (browser default)')
  })
})

describe('the address a tunnel cannot carry because only a node reads it', () => {
  // The claims and rows as the packages declare them: IPFS serves two schemes with a node row and a row that reads the network alone (which carries no `reachesNode`), Swarm one scheme with a node row.
  const claim = (scheme: string, handle: string, name: string, identity: string | undefined, reaches = true): SchemeClaim => ({ scheme, followsNames: true, ...(identity === undefined ? {} : { identity }), ...(reaches ? { reachesNode: true as const } : {}), by: { row: handle, name } })
  const row = (id: string, record: string, claims: readonly string[], kind: 'node' | 'network' | 'server' = 'node'): SchemeRowSource => ({ row: id, record, scheme: record, handle: `p${id}`, claims, name: 'Reader', ...(kind === 'node' ? { reachesNode: true as const } : {}), ...(kind === 'server' ? { endpoint: true as const } : {}) })
  const IPFS_CLAIMS = [claim('ipfs', 'pa001', 'IPFS', 'ipfs'), claim('ipns', 'pa002', 'IPFS', 'ipfs')]
  const SWARM_CLAIM = claim('bzz', 'pb001', 'Swarm', 'bzz')
  const IPFS_NODE = row('r1', 'ipfs', ['pa001', 'pa002'])
  const IPFS_GATEWAYS = row('r2', 'ipfs', ['pa001', 'pa002'], 'network')
  const SWARM_NODE = row('r3', 'bzz', ['pb001'])
  const rows = (...list: SchemeRowSource[]) => (): readonly SchemeRowSource[] => list

  afterEach(() => { ADDRESSES.claimSchemes([]) })

  it('names the integration whose rows all read from a node, for any scheme it serves', () => {
    ADDRESSES.claimSchemes([SWARM_CLAIM, ...IPFS_CLAIMS])
    expect(nodeOnlyBy('https://abc.bzz.orivon', rows(SWARM_NODE, IPFS_NODE, IPFS_GATEWAYS))).toBe('Swarm')
    // The package's second row reads over the network alone, so an IPFS address has a way to open through a tunnel.
    expect(nodeOnlyBy('https://abc.ipfs.orivon', rows(SWARM_NODE, IPFS_NODE, IPFS_GATEWAYS))).toBeUndefined()
    expect(nodeOnlyBy('https://abc.ipns.orivon', rows(SWARM_NODE, IPFS_NODE, IPFS_GATEWAYS))).toBeUndefined()
    // Without that row the same declaration reads from the node alone.
    expect(nodeOnlyBy('https://abc.ipfs.orivon', rows(IPFS_NODE))).toBe('IPFS')
  })

  it('names a third-party integration as every screen does, with the site that offered it, and needs no row of it', () => {
    ADDRESSES.claimSchemes([{ scheme: 'relay', followsNames: false, reachesNode: true, by: { row: 'pc001', name: 'Relay', site: 'relay.example' } }])
    expect(nodeOnlyBy('https://abc.relay.orivon', rows())).toBe('Relay from relay.example')
  })

  it('is no hint when the integration reaches no node, and none for a name, a scheme nobody claims or another integration\'s row', () => {
    ADDRESSES.claimSchemes([SWARM_CLAIM, claim('ipfs', 'pa001', 'IPFS', 'ipfs', false)])
    expect(nodeOnlyBy('https://abc.ipfs.orivon', rows(IPFS_NODE))).toBeUndefined()
    expect(nodeOnlyBy('https://vitalik.eth', rows(SWARM_NODE))).toBeUndefined()
    expect(nodeOnlyBy('https://abc.ar.orivon', rows(SWARM_NODE))).toBeUndefined()
    // A row that reads the network alone and belongs to another integration leaves the Swarm address as it is.
    expect(nodeOnlyBy('https://abc.bzz.orivon', rows(SWARM_NODE, row('r4', 'bzz', ['pd001'], 'network')))).toBe('Swarm')
    // A server another integration brought, which the reader reads over the network, is a way to open.
    expect(nodeOnlyBy('https://abc.bzz.orivon', rows(SWARM_NODE, row('r5', 'bzz', ['pb001'], 'server')))).toBeUndefined()
  })

  it('reads the rows only for a scheme that reaches a node', () => {
    ADDRESSES.claimSchemes([claim('ipfs', 'pa001', 'IPFS', 'ipfs', false)])
    let asked = 0
    expect(nodeOnlyBy('https://abc.ipfs.orivon', () => { asked += 1; return [] })).toBeUndefined()
    expect(nodeOnlyBy('https://vitalik.eth', () => { asked += 1; return [] })).toBeUndefined()
    expect(asked).toBe(0)
  })

  it('puts the flag and the name on the tunnel of such a website, and neither on any other', () => {
    ADDRESSES.claimSchemes([SWARM_CLAIM])
    const { routes } = routesFor()
    const sources = { ...sourcesFor(routes), isCachedApp: () => false, proxyAddress: () => '', proxyTabs: () => 0 }
    expect(tunnelFor({ ...sources, protocolRows: rows(SWARM_NODE) }, 'https://abc.bzz.orivon')).toMatchObject({ nodeOnly: true, nodeOnlyBy: 'Swarm' })
    expect(tunnelFor(sources, SITE)).toMatchObject({ nodeOnly: false })
    expect(tunnelFor(sources, SITE)).not.toHaveProperty('nodeOnlyBy')
  })
})

describe('the page a tunnel\'s row opens', () => {
  const row = { ...TOR_ENTRY, origin: 'https://tor.example' }
  const pageWith = (info: { gui?: string } | undefined): string | undefined => {
    const ctx = {
      routes: routesFor().routes,
      integrations: { entries: () => [row] },
      integrationInstall: { packageNames: { of: () => ({ name: 'com.example.tor', title: 'Tor', ...(info === undefined ? {} : { info }) }), list: () => [], paired: () => false } }
    } as unknown as Parameters<typeof viewSources>[0]
    return viewSources(ctx)?.pageOf?.(row)
  }

  it('is its package\'s name, for a package that has a page', () => {
    expect(pageWith({ gui: 'ui/index.html' })).toBe('com.example.tor')
  })

  it('is none for a package without one', () => {
    expect(pageWith({})).toBeUndefined()
    expect(pageWith(undefined)).toBeUndefined()
  })
})
