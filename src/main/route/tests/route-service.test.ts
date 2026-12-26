import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { createRouteService } from '../route-service.js'
import type { ProxySettings } from '../route-service.js'
import type { TunnelKind } from '../route-state.js'
import { tunnelTarget } from '../tunnel-targets.js'
import { RouteStore } from '../route-store.js'

const OTHER_APP = 'https://other-app.example'
const APP = 'https://one.example'


function service (savedProxy: string, savedKind: TunnelKind = 'socks5', extra: { readonly onTunnelMoved?: () => void } = {}) {
  const store = new RouteStore(null)
  return createRouteService({
    store,
    savedProxy,
    savedKind,
    ...extra,
    electron: {
      broker: () => undefined,
      sessionFor: () => ({ setProxy: async () => {}, closeAllConnections: async () => {} }),
      embedPartition: (origin) => `embed:${origin}`,
      allContents: () => [],
      onContentsCreated: () => {},
      onLogin: () => {}
    }
  })
}

function settingsWith (initial: string, initialKind: TunnelKind = 'socks5', initialEverywhere = false): ProxySettings & { set: (value: string) => void, setKind: (kind: TunnelKind) => void, setEverywhere: (value: boolean) => void } {
  let value = initial
  let kind = initialKind
  let everywhere = initialEverywhere
  const listeners = new Set<(change: { readonly key: string }) => void>()
  const tell = (key: string): void => { for (const listener of [...listeners]) listener({ key }) }
  return {
    get: ((key: string) => key === 'network.route.kind' ? kind : key === 'network.route.proxy' ? value : everywhere) as ProxySettings['get'],
    onChange: (listener) => { listeners.add(listener); return () => { listeners.delete(listener) } },
    set: (next) => { value = next; tell('network.route.proxy') },
    setKind: (next) => { kind = next; tell('network.route.kind') },
    setEverywhere: (next) => { everywhere = next; tell('network.tunnel.everywhere') }
  }
}

describe('the route service', () => {
  it('uses the saved proxy until the settings are followed, and nothing when it is not an address', () => {
    expect(service('127.0.0.1:9050').proxy()).toEqual({ host: '127.0.0.1', port: 9050 })
    expect(service('').proxy()).toBeUndefined()
    expect(service('nonsense').proxy()).toBeUndefined()
  })

  it('follows the settings, and tells a routed app\'s listeners when the proxy changes', () => {
    const routes = service('127.0.0.1:9050')
    routes.store.setEntry(APP, 'socks5')
    const settings = settingsWith('127.0.0.1:9050')
    const heard = vi.fn()
    routes.hub.onChange(heard)
    routes.followSettings(settings)
    expect(heard).not.toHaveBeenCalled()

    settings.set('127.0.0.1:9150')

    expect(routes.proxy()).toEqual({ host: '127.0.0.1', port: 9150 })
    expect(heard).toHaveBeenCalledWith(APP, true, 'proxy')
  })

  it('tells the verifier host to start again when the saved address or kind of tunnel moves, since whether a tunnel has an address is read when its config is built, and not when the settings say what it knew', () => {
    const moved = vi.fn()
    const routes = service('127.0.0.1:9050', 'socks5', { onTunnelMoved: moved })
    const settings = settingsWith('127.0.0.1:9050')
    routes.followSettings(settings)
    expect(moved).not.toHaveBeenCalled()

    settings.set('')
    expect(moved).toHaveBeenCalledTimes(1)
    settings.set('127.0.0.1:9150')
    expect(moved).toHaveBeenCalledTimes(2)
    settings.setKind('nym')
    expect(moved).toHaveBeenCalledTimes(3)
    settings.setEverywhere(true)
    expect(moved, 'a setting that moves no address and no kind of tunnel moves nothing here').toHaveBeenCalledTimes(3)
  })

  it('tells whoever holds connections through the proxy when its address changes or goes', () => {
    const routes = service('127.0.0.1:9050')
    const settings = settingsWith('127.0.0.1:9050')
    const moves: string[] = []
    routes.onTunnelGone((kind) => { moves.push(kind) })
    routes.followSettings(settings)
    expect(moves).toEqual([])
    settings.set('127.0.0.1:9150')
    settings.set('')
    expect(moves).toEqual(['socks5', 'socks5'])
  })

  it('starts from the saved browser-wide setting and follows its changes, telling the shared identity and each app that follows the default', () => {
    const store = new RouteStore(null)
    const routes = createRouteService({ store, savedProxy: '127.0.0.1:9050', savedKind: 'socks5', savedEverywhere: false, installed: () => [APP], electron: { broker: () => undefined, isApp: (origin) => origin === APP, sessionFor: () => ({ setProxy: async () => {}, closeAllConnections: async () => {} }), embedPartition: (origin) => `embed:${origin}`, allContents: () => [], onContentsCreated: () => {}, onLogin: () => {} } })
    const settings = settingsWith('127.0.0.1:9050')
    const heard = vi.fn()
    routes.hub.onChange(heard)
    routes.followSettings(settings)
    expect(routes.everywhere()).toBe(false)
    expect(routes.hub.isRouted(APP)).toBe(false)

    settings.setEverywhere(true)

    expect(routes.everywhere()).toBe(true)
    expect(routes.hub.isRouted(APP)).toBe(true)
    expect(heard.mock.calls).toEqual([['orivon-shared-tunnel', true, 'switch'], [APP, true, 'switch']])
  })

  it('says which tunnel is the choice, from the saved one and then from the settings, and hands it to the hub and the switch', () => {
    const routes = service('127.0.0.1:9050', 'socks5')
    expect(routes.defaultKind()).toBe('socks5')
    const settings = settingsWith('127.0.0.1:9050', 'socks5')
    routes.followSettings(settings)
    settings.setKind('nym')
    expect(routes.defaultKind()).toBe('nym')
  })

  it('applies a setting that differs from the saved one the moment it is followed', () => {
    const routes = service('')
    routes.followSettings(settingsWith('127.0.0.1:9050'))
    expect(routes.proxy()).toEqual({ host: '127.0.0.1', port: 9050 })
  })

  it('clears the route of an app that is forgotten, and tells the listeners the app is no longer routed', async () => {
    const routes = service('127.0.0.1:9050')
    routes.store.setEntry(APP, 'nym')
    const heard = vi.fn()
    routes.hub.onChange(heard)

    routes.forget(APP)
    await routes.controller.settled()

    expect(routes.store.has(APP)).toBe(false)
    expect(routes.hub.isRouted(APP)).toBe(false)
    expect(heard).toHaveBeenCalledWith(APP, false, 'switch')
  })

  it('keeps the route of an app whose clearing could not be saved', () => {
    const dir = mkdtempSync(join(tmpdir(), 'orivon-routes-service-'))
    try {
      const path = join(dir, 'routes.json')
      const store = new RouteStore(path)
      store.setEntry(APP, 'nym')
      rmSync(path)
      mkdirSync(path)
      const routes = createRouteService({ store, savedProxy: '127.0.0.1:9050', savedKind: 'socks5', electron: { broker: () => undefined, sessionFor: () => ({ setProxy: async () => {}, closeAllConnections: async () => {} }), embedPartition: (origin) => `embed:${origin}`, allContents: () => [], onContentsCreated: () => {}, onLogin: () => {} } })

      routes.forget(APP)

      expect(routes.hub.isRouted(APP)).toBe(true)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('leaves through Nym when that is the choice, whatever address is saved, and through the address when it is not', () => {
    expect(service('127.0.0.1:9050', 'nym').proxy()).toEqual(tunnelTarget('nym'))
    expect(service('', 'nym').proxy()).toEqual(tunnelTarget('nym'))
    expect(service('127.0.0.1:9050', 'socks5').proxy()).toEqual({ host: '127.0.0.1', port: 9050 })
  })

  it('leaves an origin with a tunnel of its own where it is when the default moves, and tells only the origins on the proxy when its address changes', () => {
    const routes = service('127.0.0.1:9050', 'socks5')
    routes.store.setEntry(APP, 'socks5')
    routes.store.setEntry(OTHER_APP, 'nym')
    const settings = settingsWith('127.0.0.1:9050', 'socks5')
    const heard = vi.fn()
    routes.hub.onChange(heard)
    routes.followSettings(settings)

    settings.setKind('nym')
    expect(routes.proxy()).toEqual(tunnelTarget('nym'))
    expect(routes.defaultKind()).toBe('nym')
    expect(heard, 'each origin keeps the tunnel it picked').not.toHaveBeenCalled()
    expect(routes.hub.kindOf(APP)).toBe('socks5')
    expect(routes.hub.kindOf(OTHER_APP)).toBe('nym')

    settings.set('127.0.0.1:9150')
    expect(routes.targetOf('socks5')).toEqual({ host: '127.0.0.1', port: 9150 })
    expect(heard.mock.calls, 'only the origin on the proxy hears of its address').toEqual([[APP, true, 'proxy']])

    settings.setKind('socks5')
    expect(routes.proxy()).toEqual({ host: '127.0.0.1', port: 9150 })
  })

  it('fails a routed app\'s connection closed when the build\'s tunnel cannot run, and never dials direct', async () => {
    const routes = service('', 'nym')
    routes.followThirdPartyTunnels({ on: () => [{ key: 'nym', principal: 'integration:https://nym.orivon.eth#nym', name: 'Nym' }], endpoint: async () => { throw new Error('the tunnel is not in this build') }, onChange: () => () => {} })
    routes.store.setEntry(APP, 'nym')
    const route = routes.hub.routeFor(APP)
    await expect(route?.provider.connect('service.example', 443, new AbortController().signal)).rejects.toThrow(/not in this build/)
  })

  it('hands the settings to the name relay once they are followed, and not before', () => {
    const followRelay = vi.fn()
    const routes = createRouteService({
      store: new RouteStore(null),
      savedProxy: '',
      savedKind: 'socks5',
      followRelay,
      electron: { broker: () => undefined, sessionFor: () => ({ setProxy: async () => {}, closeAllConnections: async () => {} }), embedPartition: (origin) => `embed:${origin}`, allContents: () => [], onContentsCreated: () => {}, onLogin: () => {} }
    })
    expect(followRelay).not.toHaveBeenCalled()
    const settings = settingsWith('')
    routes.followSettings(settings)
    expect(followRelay).toHaveBeenCalledExactlyOnceWith(settings)
  })

})
