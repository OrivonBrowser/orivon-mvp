import { describe, expect, it } from 'vitest'
import type { ActiveTunnel } from '../../route/third-party-tunnels.js'
import type { TunnelFallback } from '../../route/route-switch.js'
import { chosenRowsFor } from '../site-uses.js'
import { tunnelFor } from '../site-info-tunnel.js'
import type { Routes } from '../site-info-tunnel.js'
import { thirdPartyTunnelView, tunnelRemoved } from '../site-info.js'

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
  return { tunnel: tunnelFor({ routes, isCachedApp: () => isCachedApp, proxyAddress: () => '' }, SITE), asked }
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

  it('never names a fall back to the third-party tunnel itself, and keeps what says it was not removed', () => {
    expect(tunnelRemoved({ name: 'Tor', builtIn: 'integration' })).toEqual({ name: 'Tor', builtIn: 'nym' })
    expect(tunnelRemoved({ name: 'Tor', builtIn: 'socks5', stillInstalled: true })).toEqual({ name: 'Tor', builtIn: 'socks5', stillInstalled: true })
    expect(tunnelRemoved(undefined)).toBeUndefined()
  })

  it('is the name the Uses page reads for the tunnel a site goes through', () => {
    expect(chosenRowsFor({ via: 'integration', following: false, integration: { name: 'Tor' } }, false)).toEqual([{ id: 'tunnel', label: 'Tunnel', value: 'Tor', page: 'tunnels' }])
    expect(chosenRowsFor({ via: 'integration', following: true, integration: { name: 'Tor' } }, false)[0]?.value).toBe('Tor (browser default)')
  })
})
