import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createRouteService } from '../route-service.js'
import type { ProxySettings } from '../route-service.js'
import type { TunnelKind } from '../route-state.js'
import { NYM_TARGET } from '../nym-provider.js'
import type { NymSubsystem } from '../nym-subsystem.js'
import type { NymPrivacy } from '../../../protocols/nym-tunnel/protocol.js'
import { RouteStore } from '../route-store.js'
import { noteTunnelAnswered, resetTunnelsAnswered, tunnelsAnswered } from '../tunnel-answered.js'

const OTHER_APP = 'https://other-app.example'
const APP = 'https://one.example'

const FAKE_NYM: NymSubsystem = { ensure: async () => ({ port: 1, secret: 's' }), endpoint: () => undefined, state: () => ({ state: 'off' }), onChange: () => () => {}, test: async () => ({ ok: true, ms: 1 }), tunnels: () => ({ connecting: 0, ready: 0 }), processInfo: () => undefined, setEnabled: () => {}, setPrivacy: () => {}, stop: () => {} }

function service (savedProxy: string, savedKind: TunnelKind = 'socks5', nym: NymSubsystem = FAKE_NYM, extra: { readonly onTunnelMoved?: () => void } = {}) {
  const store = new RouteStore(null)
  return createRouteService({
    store,
    savedProxy,
    savedKind,
    nym,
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

function settingsWith (initial: string, initialKind: TunnelKind = 'socks5', initialEverywhere = false): ProxySettings & { set: (value: string) => void, setKind: (kind: TunnelKind) => void, setEverywhere: (value: boolean) => void, setNym: (value: boolean) => void, setPrivacy: (level: NymPrivacy) => void } {
  let nymOn = true
  let privacy: NymPrivacy = 'balanced'
  let value = initial
  let kind = initialKind
  let everywhere = initialEverywhere
  const listeners = new Set<(change: { readonly key: string }) => void>()
  const tell = (key: string): void => { for (const listener of [...listeners]) listener({ key }) }
  return {
    get: ((key: string) => key === 'network.route.kind' ? kind : key === 'network.route.proxy' ? value : key === 'network.nym.enabled' ? nymOn : key === 'network.nym.privacy' ? privacy : everywhere) as ProxySettings['get'],
    onChange: (listener) => { listeners.add(listener); return () => { listeners.delete(listener) } },
    set: (next) => { value = next; tell('network.route.proxy') },
    setKind: (next) => { kind = next; tell('network.route.kind') },
    setEverywhere: (next) => { everywhere = next; tell('network.tunnel.everywhere') },
    setNym: (next) => { nymOn = next; tell('network.nym.enabled') },
    setPrivacy: (next) => { privacy = next; tell('network.nym.privacy') }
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
    const routes = service('127.0.0.1:9050', 'socks5', FAKE_NYM, { onTunnelMoved: moved })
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

  it('starts from the saved browser-wide setting and follows its changes, telling the shared identity and each app that follows the default', () => {
    const store = new RouteStore(null)
    const routes = createRouteService({ store, savedProxy: '127.0.0.1:9050', savedKind: 'socks5', nym: FAKE_NYM, savedEverywhere: false, installed: () => [APP], electron: { broker: () => undefined, isApp: (origin) => origin === APP, sessionFor: () => ({ setProxy: async () => {}, closeAllConnections: async () => {} }), embedPartition: (origin) => `embed:${origin}`, allContents: () => [], onContentsCreated: () => {}, onLogin: () => {} } })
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
      const routes = createRouteService({ store, savedProxy: '127.0.0.1:9050', savedKind: 'socks5', nym: FAKE_NYM, electron: { broker: () => undefined, sessionFor: () => ({ setProxy: async () => {}, closeAllConnections: async () => {} }), embedPartition: (origin) => `embed:${origin}`, allContents: () => [], onContentsCreated: () => {}, onLogin: () => {} } })

      routes.forget(APP)

      expect(routes.hub.isRouted(APP)).toBe(true)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('leaves through Nym when that is the choice, whatever address is saved, and through the address when it is not', () => {
    expect(service('127.0.0.1:9050', 'nym').proxy()).toBe(NYM_TARGET)
    expect(service('', 'nym').proxy()).toBe(NYM_TARGET)
    expect(service('127.0.0.1:9050', 'socks5').proxy()).toEqual({ host: '127.0.0.1', port: 9050 })
  })

  it('gives a route to Nym the Nym provider, and a route to an address the SOCKS5 one', () => {
    const routes = service('127.0.0.1:9050', 'nym')
    expect(routes.providerFor('https://one.example', NYM_TARGET)).toBeDefined()
    expect(routes.providerFor('https://one.example', { host: '127.0.0.1', port: 9050 })).toBeUndefined()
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
    expect(routes.proxy()).toBe(NYM_TARGET)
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

  it('hands the person\'s Nym switch to Nym when the settings are followed, and again when it changes', () => {
    const setEnabled = vi.fn()
    const routes = service('', 'nym', { ...FAKE_NYM, setEnabled })
    const settings = settingsWith('', 'nym')
    routes.followSettings(settings)
    expect(setEnabled).toHaveBeenLastCalledWith(true)
    settings.setNym(false)
    expect(setEnabled).toHaveBeenLastCalledWith(false)
  })

  it('gives Nym the saved privacy level when the settings are followed, and each change after it', () => {
    const levels: NymPrivacy[] = []
    const routes = service('', 'nym', { ...FAKE_NYM, setPrivacy: (level) => { levels.push(level) } })
    const settings = settingsWith('')
    settings.setPrivacy('strongest')
    routes.followSettings(settings)
    expect(levels).toEqual(['strongest'])
    settings.setPrivacy('balanced')
    settings.set('127.0.0.1:9050')
    expect(levels).toEqual(['strongest', 'balanced'])
  })

  it('fails a routed app\'s connection closed when Nym cannot run, and never dials direct', async () => {
    const unavailable: NymSubsystem = { ...FAKE_NYM, ensure: async () => { throw new Error('the Nym tunnel is not in this build') } }
    const routes = service('', 'nym', unavailable)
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
      nym: FAKE_NYM,
      followRelay,
      electron: { broker: () => undefined, sessionFor: () => ({ setProxy: async () => {}, closeAllConnections: async () => {} }), embedPartition: (origin) => `embed:${origin}`, allContents: () => [], onContentsCreated: () => {}, onLogin: () => {} }
    })
    expect(followRelay).not.toHaveBeenCalled()
    const settings = settingsWith('')
    routes.followSettings(settings)
    expect(followRelay).toHaveBeenCalledExactlyOnceWith(settings)
  })

})

describe('what answered through Nym is forgotten when what carries it moves', () => {
  afterEach(() => { resetTunnelsAnswered() })

  /** A Nym whose host listens at the endpoint `move` last gave, and that says so to whoever listens. */
  function movingNym () {
    let endpoint: { port: number, secret: string } | undefined
    const listeners = new Set<() => void>()
    const nym: NymSubsystem = { ...FAKE_NYM, endpoint: () => endpoint, onChange: (listener) => { listeners.add(listener); return () => { listeners.delete(listener) } } }
    return { nym, move: (next: typeof endpoint) => { endpoint = next; for (const listener of [...listeners]) listener() }, tell: () => { for (const listener of [...listeners]) listener() } }
  }

  it('is forgotten when Nym\'s host starts again at another endpoint, so the next host starts not answered, and not at a report that moved nothing', () => {
    const { nym, move, tell } = movingNym()
    service('', 'nym', nym)
    const first = { port: 7001, secret: 'a' }
    move(first)
    noteTunnelAnswered('nym')
    noteTunnelAnswered('socks5')
    expect(tunnelsAnswered()).toEqual(['nym', 'socks5'])
    tell()
    expect(tunnelsAnswered()).toEqual(['nym', 'socks5'])
    move({ port: 7002, secret: 'b' })
    expect(tunnelsAnswered()).toEqual(['socks5'])
    noteTunnelAnswered('nym')
    move(undefined)
    expect(tunnelsAnswered()).toEqual(['socks5'])
  })

  it('is forgotten when the privacy level Nym\'s tunnels are made at changes, and not when the settings are first followed', () => {
    const routes = service('', 'nym')
    const settings = settingsWith('', 'nym')
    noteTunnelAnswered('nym')
    routes.followSettings(settings)
    expect(tunnelsAnswered()).toEqual(['nym'])
    settings.setPrivacy('strongest')
    expect(tunnelsAnswered()).toEqual([])
    noteTunnelAnswered('nym')
    settings.setPrivacy('strongest')
    expect(tunnelsAnswered()).toEqual(['nym'])
  })
})
