import { afterEach, describe, expect, it } from 'vitest'
import { BUILTIN_ADDRESSES } from '../../../protocols/builtin.js'
import type { SchemeClaim } from '../../../protocols/scheme-claims.js'
import type { SchemeRowSource } from '../../../protocols/verifier-host/scheme-row-source.js'
import type { ActiveTunnel } from '../../route/third-party-tunnels.js'
import type { TunnelFallback } from '../../route/route-switch.js'
import { chosenRowsFor } from '../site-uses.js'
import { nodeOnlyBy, tunnelFor } from '../site-info-tunnel.js'
import type { Routes } from '../site-info-tunnel.js'
import { thirdPartyTunnelView } from '../site-info.js'

const SITE = 'https://news.example'
const TOR: ActiveTunnel = { principal: 'integration:https://tor.example#tunnel', name: 'Tor' }

interface Options {
  active?: ActiveTunnel
  via?: 'nym' | 'socks5' | 'integration'
  entry?: 'nym' | 'socks5' | 'integration' | 'off'
  fell?: TunnelFallback
  blocked?: Partial<Record<'nym' | 'socks5' | 'integration', 'no-proxy' | 'not-cached'>>
  defaultKind?: 'nym' | 'socks5' | 'integration'
}

function routesFor (options: Options = {}): { readonly routes: Routes, readonly asked: string[] } {
  const asked: string[] = []
  const routes = {
    activeTunnel: () => options.active,
    hub: { kindOf: () => options.via, unreadable: () => false, isEverywhere: () => false, profileFor: () => undefined },
    store: { stateOf: () => options.entry, entries: () => [] },
    defaultKind: () => options.defaultKind ?? 'nym',
    nym: { state: () => ({ state: 'off' }) },
    routeSwitch: {
      blockedFor: (_origin: string, kind: string) => { asked.push(kind); return options.blocked?.[kind as 'nym'] },
      noticeFor: (_origin: string, kind: string | null) => kind === null ? undefined : 'integration',
      fallback: () => options.fell
    }
  } as unknown as Routes
  return { routes, asked }
}

const tunnelOf = (options: Options, isCachedApp = false) => {
  const { routes, asked } = routesFor(options)
  return { tunnel: tunnelFor({ routes, isCachedApp: () => isCachedApp, proxyAddress: () => '', proxyTabs: () => 0 }, SITE), asked }
}

describe('the tunnel integration as a third tunnel of a site', () => {
  it('is offered with its name and the site it came from while one is active, and asked about like the other two', () => {
    const { tunnel, asked } = tunnelOf({ active: TOR, via: 'integration', entry: 'integration', defaultKind: 'integration' })
    expect(tunnel).toMatchObject({ via: 'integration', following: false, defaultKind: 'integration', integration: { name: 'Tor', origin: 'https://tor.example' } })
    expect(asked).toEqual(['nym', 'socks5', 'integration'])
  })

  it('is not offered, and not asked about, while none is active: a private window that does not allow it, or one held to Nym, has none', () => {
    const { tunnel, asked } = tunnelOf({ via: 'nym' })
    expect(tunnel).not.toHaveProperty('integration')
    expect(asked).toEqual(['nym', 'socks5'])
  })

  it('asks the storage notice first for the profile of the third-party tunnel, and says an app\'s files must be held here', () => {
    expect(tunnelOf({ active: TOR, via: 'nym', entry: 'nym' }).tunnel?.notices).toMatchObject({ integration: 'integration', socks5: 'integration' })
    expect(tunnelOf({ active: TOR, blocked: { integration: 'not-cached' } }, true).tunnel?.blocked).toEqual({ integration: 'not-kept' })
  })

  it('names the tunnel that went away to a site that chose it, which goes through the built-in tunnel now, and to no other site', () => {
    const fell: TunnelFallback = { name: 'Tor', builtIn: 'nym' }
    expect(tunnelOf({ via: 'nym', entry: 'integration', fell }).tunnel?.removed).toEqual({ name: 'Tor', builtIn: 'nym' })
    expect(tunnelOf({ via: 'nym', entry: 'nym', fell }).tunnel, 'a site that chose another tunnel').not.toHaveProperty('removed')
    expect(tunnelOf({ via: 'nym', fell }).tunnel, 'a site that follows the default').not.toHaveProperty('removed')
    expect(tunnelOf({ active: TOR, via: 'integration', entry: 'integration', fell }).tunnel, 'once a tunnel is active again').not.toHaveProperty('removed')
  })

  it('names the built-in tunnel that carries the site now, not the one noted when the tunnel went away', () => {
    expect(tunnelOf({ via: 'socks5', entry: 'integration', fell: { name: 'Tor', builtIn: 'nym' } }).tunnel?.removed).toEqual({ name: 'Tor', builtIn: 'socks5' })
  })

  it('says the tunnel is still installed when it was switched off and not removed', () => {
    expect(tunnelOf({ via: 'socks5', entry: 'integration', fell: { name: 'Tor', builtIn: 'socks5', stillInstalled: true } }).tunnel?.removed).toEqual({ name: 'Tor', builtIn: 'socks5', stillInstalled: true })
  })
})

describe('how a page names the tunnel integration', () => {
  it('reads its name and the origin of the site it came from, and nothing for a principal that is not an integration\'s', () => {
    expect(thirdPartyTunnelView(TOR)).toEqual({ name: 'Tor', origin: 'https://tor.example' })
    expect(thirdPartyTunnelView({ principal: 'https://tor.example', name: 'Tor' })).toBeUndefined()
    expect(thirdPartyTunnelView(undefined)).toBeUndefined()
  })

  it('is the name the Uses page reads for the tunnel a site goes through', () => {
    expect(chosenRowsFor({ via: 'integration', following: false, integration: { name: 'Tor' } }, false)).toEqual([{ id: 'tunnel', label: 'Tunnel', value: 'Tor', page: 'tunnels' }])
    expect(chosenRowsFor({ via: 'integration', following: true, integration: { name: 'Tor' } }, false)[0]?.value).toBe('Tor (browser default)')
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

  afterEach(() => { BUILTIN_ADDRESSES.claimSchemes([]) })

  it('names the integration whose rows all read from a node, for any scheme it serves', () => {
    BUILTIN_ADDRESSES.claimSchemes([SWARM_CLAIM, ...IPFS_CLAIMS])
    expect(nodeOnlyBy('https://abc.bzz.orivon', rows(SWARM_NODE, IPFS_NODE, IPFS_GATEWAYS))).toBe('Swarm')
    // The package's second row reads over the network alone, so an IPFS address has a way to open through a tunnel.
    expect(nodeOnlyBy('https://abc.ipfs.orivon', rows(SWARM_NODE, IPFS_NODE, IPFS_GATEWAYS))).toBeUndefined()
    expect(nodeOnlyBy('https://abc.ipns.orivon', rows(SWARM_NODE, IPFS_NODE, IPFS_GATEWAYS))).toBeUndefined()
    // Without that row the same declaration reads from the node alone.
    expect(nodeOnlyBy('https://abc.ipfs.orivon', rows(IPFS_NODE))).toBe('IPFS')
  })

  it('names a third-party integration as every screen does, with the site that offered it, and needs no row of it', () => {
    BUILTIN_ADDRESSES.claimSchemes([{ scheme: 'relay', followsNames: false, reachesNode: true, by: { row: 'pc001', name: 'Relay', site: 'relay.example' } }])
    expect(nodeOnlyBy('https://abc.relay.orivon', rows())).toBe('Relay from relay.example')
  })

  it('is no hint when the integration reaches no node, and none for a name, a scheme nobody claims or another integration\'s row', () => {
    BUILTIN_ADDRESSES.claimSchemes([SWARM_CLAIM, claim('ipfs', 'pa001', 'IPFS', 'ipfs', false)])
    expect(nodeOnlyBy('https://abc.ipfs.orivon', rows(IPFS_NODE))).toBeUndefined()
    expect(nodeOnlyBy('https://vitalik.eth', rows(SWARM_NODE))).toBeUndefined()
    expect(nodeOnlyBy('https://abc.ar.orivon', rows(SWARM_NODE))).toBeUndefined()
    // A row that reads the network alone and belongs to another integration leaves the Swarm address as it is.
    expect(nodeOnlyBy('https://abc.bzz.orivon', rows(SWARM_NODE, row('r4', 'bzz', ['pd001'], 'network')))).toBe('Swarm')
    // A server another integration brought, which the reader reads over the network, is a way to open.
    expect(nodeOnlyBy('https://abc.bzz.orivon', rows(SWARM_NODE, row('r5', 'bzz', ['pb001'], 'server')))).toBeUndefined()
  })

  it('reads the rows only for a scheme that reaches a node', () => {
    BUILTIN_ADDRESSES.claimSchemes([claim('ipfs', 'pa001', 'IPFS', 'ipfs', false)])
    let asked = 0
    expect(nodeOnlyBy('https://abc.ipfs.orivon', () => { asked += 1; return [] })).toBeUndefined()
    expect(nodeOnlyBy('https://vitalik.eth', () => { asked += 1; return [] })).toBeUndefined()
    expect(asked).toBe(0)
  })

  it('puts the flag and the name on the tunnel of such a website, and neither on any other', () => {
    BUILTIN_ADDRESSES.claimSchemes([SWARM_CLAIM])
    const { routes } = routesFor()
    const sources = { routes, isCachedApp: () => false, proxyAddress: () => '', proxyTabs: () => 0 }
    expect(tunnelFor({ ...sources, protocolRows: rows(SWARM_NODE) }, 'https://abc.bzz.orivon')).toMatchObject({ nodeOnly: true, nodeOnlyBy: 'Swarm' })
    expect(tunnelFor(sources, SITE)).toMatchObject({ nodeOnly: false })
    expect(tunnelFor(sources, SITE)).not.toHaveProperty('nodeOnlyBy')
  })
})
