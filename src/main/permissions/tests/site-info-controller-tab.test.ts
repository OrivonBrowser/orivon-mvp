import { NYM_SWITCHED_OFF } from '../../route/nym-subsystem.js'
import { describe, expect, it, vi } from 'vitest'
import { createBroker } from '../../../broker/index.js'
import { baseDeps } from '../../../broker/tests/index.test-helpers.js'
import type { SubsystemContext } from '../../registry.js'
import { profileOrigin } from '../../route/route-hub.js'
import type { TabTunnelChoice } from '../../route/tab-tunnel.js'
import { createSiteInfoController } from '../site-info-controller.js'
import type { SiteTrustSources } from '../site-info-controller.js'
import type { TabTunnels } from '../site-info-tab.js'
import { mixedVerdict } from '../../../trust/score-mix.js'
import { RELAY_ENTRY, RELAY_KEY } from './tunnel-fixtures.test-helpers.js'

const NO_TRUST: SiteTrustSources = {
  isOriginServedFromCacheSync: () => false,
  pinCoverageFor: () => undefined,
  nameEvidenceFor: async () => undefined,
  levelOverrideFor: () => undefined,
  deliveryOverrideFor: () => undefined,
  localDdocHashFor: async () => undefined,
  providerVerdictFor: async () => mixedVerdict([{ status: 'off' }], true)
}
const ctxWith = (): SubsystemContext => ({ broker: createBroker(baseDeps()) }) as unknown as SubsystemContext

describe('createSiteInfoController -- the tunnel of a tab', () => {
  interface Options {
    everywhere?: boolean
    defaultKind?: string
    /** The installed tunnel is on. */
    integration?: boolean
    unreadable?: boolean
    /** The profile every website is in while the settings cannot be read. */
    unreadableProfile?: 'nym' | 'socks5'
    nymOff?: boolean
    noProxy?: boolean
    routeState?: string
  }
  const asked: string[] = []
  function routesFor (options: Options = {}): SubsystemContext['routes'] {
    asked.length = 0
    return {
      hub: {
        state: (origin: string) => { asked.push(origin); return options.routeState ?? 'ok' },
        unreadable: () => options.unreadable === true,
        profileFor: () => options.unreadable === true ? options.unreadableProfile ?? 'nym' : undefined,
        isEverywhere: () => options.everywhere === true,
        kindOf: () => options.defaultKind ?? 'nym'
      },
      installed: options.integration === true ? [RELAY_ENTRY] : [],
      store: { entries: () => [] },
      routeSwitch: {},
      defaultKind: () => options.defaultKind ?? 'nym',
      targetOf: (kind: string) => kind === RELAY_KEY ? (options.integration === true ? { host: '127.0.0.1', port: 9060 } : undefined) : kind === 'socks5' && options.noProxy === true ? undefined : { host: '127.0.0.1', port: 9050 },
      nym: { state: () => options.nymOff === true ? { state: 'unavailable', cause: 'other', reason: NYM_SWITCHED_OFF } : { state: 'ready' } }
    } as unknown as SubsystemContext['routes']
  }
  /** One open tab, 't1', whose choice `set` replaces unless `stuck` says the move could not be made. */
  function tabs (choice: TabTunnelChoice | undefined, stuck = false): TabTunnels & { choice: () => TabTunnelChoice | undefined, set: ReturnType<typeof vi.fn> } {
    let current = choice
    const set = vi.fn((_id: string, next: TabTunnelChoice | null) => { if (!stuck) current = next ?? undefined })
    return { choiceOf: (id) => id === 't1' ? { choice: current } : undefined, set, choice: () => current }
  }
  const controllerFor = (routes: SubsystemContext['routes'], tabSet: TabTunnels, privateTunnel: 'nym' | null = null) =>
    createSiteInfoController({ ...ctxWith(), routes, privateTunnel, integrations: { entries: () => (routes as unknown as { installed?: unknown[] } | undefined)?.installed ?? [] } } as unknown as SubsystemContext, NO_TRUST, undefined, undefined, undefined, tabSet)

  it('describes a tab with no choice as following the browser, with nothing lit while the whole browser is not on a tunnel', async () => {
    const info = await controllerFor(routesFor(), tabs(undefined)).tabInfoFor('t1')
    expect(info).toMatchObject({ origin: '', displayOrigin: 'This tab', tunnel: { subject: 'tab', via: null, following: true, notices: {} }, everywhere: false })
    expect(info?.route).toBeUndefined()
    expect(info?.nym).toBeUndefined()
  })

  it('has nothing for a tab that is not open, and while routes are not running', async () => {
    expect(await controllerFor(routesFor(), tabs(undefined)).tabInfoFor('gone')).toBeUndefined()
    expect(await controllerFor(undefined, tabs('nym')).tabInfoFor('t1')).toBeUndefined()
  })

  it('says a tab with a choice goes through it, reads the route of that tunnel\'s profile and asks what Nym is doing for Nym', async () => {
    const nym = await controllerFor(routesFor({ routeState: 'down' }), tabs('nym')).tabInfoFor('t1')
    expect(nym).toMatchObject({ tunnelKind: 'nym', route: 'down', nym: { state: 'ready' }, tunnel: { via: 'nym', following: false, tabChoice: 'nym' } })
    expect(asked).toEqual(['orivon-tunnel-profile'])
    const proxy = await controllerFor(routesFor(), tabs('socks5')).tabInfoFor('t1')
    expect(proxy).toMatchObject({ tunnelKind: 'socks5', route: 'ok', tunnel: { via: 'socks5', tabChoice: 'socks5' } })
    expect(proxy?.nym).toBeUndefined()
    expect(asked).toEqual(['orivon-proxy-profile'])
  })

  it('reads the shared route for a tab that follows the whole browser\'s tunnel', async () => {
    const info = await controllerFor(routesFor({ everywhere: true, defaultKind: 'socks5' }), tabs(undefined)).tabInfoFor('t1')
    expect(info).toMatchObject({ tunnelKind: 'socks5', everywhere: true, route: 'ok', tunnel: { via: 'socks5', following: true } })
    expect(asked).toEqual(['orivon-shared-tunnel'])
  })

  describe('with an installed tunnel that is on', () => {
    it('lists it as a third tunnel and lights it for a tab that chose it, reading the route of its profile', async () => {
      const info = await controllerFor(routesFor({ integration: true }), tabs(RELAY_KEY)).tabInfoFor('t1')
      expect(info).toMatchObject({ tunnelKind: RELAY_KEY, route: 'ok', tunnel: { via: RELAY_KEY, following: false, tabChoice: RELAY_KEY } })
      expect(info?.tunnel?.tunnels[2]).toMatchObject({ key: RELAY_KEY, name: 'Relay' })
      expect(info?.nym).toBeUndefined()
      expect(asked).toEqual([profileOrigin(RELAY_KEY)])
    })

    it('lights it for a tab that follows a whole browser on it', async () => {
      const info = await controllerFor(routesFor({ integration: true, everywhere: true, defaultKind: RELAY_KEY }), tabs(undefined)).tabInfoFor('t1')
      expect(info).toMatchObject({ tunnelKind: RELAY_KEY, everywhere: true, tunnel: { via: RELAY_KEY, following: true, defaultKind: RELAY_KEY } })
    })

    it('offers it to a tab to take, and gives the tab no tunnel it cannot reach', async () => {
      const set = tabs(undefined)
      expect(await controllerFor(routesFor({ integration: true }), set).setTabTunnel('t1', RELAY_KEY)).toBe(true)
      expect(set.choice()).toBe(RELAY_KEY)
      const none = tabs(undefined)
      expect(await controllerFor(routesFor(), none).setTabTunnel('t1', RELAY_KEY), 'it is not on, so there is nothing to go through').toBe(false)
      expect(none.set).not.toHaveBeenCalled()
    })

    it('keeps a tab whose tunnel is gone on it, never on another, and tells no tunnel is carrying it', async () => {
      const info = await controllerFor(routesFor({ defaultKind: 'socks5' }), tabs(RELAY_KEY)).tabInfoFor('t1')
      expect(info).toMatchObject({ tunnelKind: RELAY_KEY, tunnel: { via: RELAY_KEY, tabChoice: RELAY_KEY, blocked: { [RELAY_KEY]: 'missing' } } })
      expect(info?.nym, 'Nym does not carry it').toBeUndefined()
    })

    it('lists a tunnel that went away to the tab that chose it, stopped and by name, and to no other tab', async () => {
      await controllerFor(routesFor({ integration: true }), tabs(undefined)).tabInfoFor('t1')
      const info = await controllerFor(routesFor({ defaultKind: 'socks5' }), tabs(RELAY_KEY)).tabInfoFor('t1')
      expect(info?.tunnel?.tunnels[2]).toMatchObject({ key: RELAY_KEY, name: 'Relay', state: 'missing' })
      const following = await controllerFor(routesFor(), tabs(undefined)).tabInfoFor('t1')
      expect(following?.tunnel?.tunnels.map((view) => view.key), 'a tab that never chose it is not told').toEqual(['nym', 'socks5'])
      const active = await controllerFor(routesFor({ integration: true }), tabs(RELAY_KEY)).tabInfoFor('t1')
      expect(active?.tunnel?.blocked, 'one that is on again is stopped no more').toEqual({})
    })
  })

  it('has no route for a tab set to go direct, even while the whole browser is on a tunnel', async () => {
    const info = await controllerFor(routesFor({ everywhere: true }), tabs('direct')).tabInfoFor('t1')
    expect(info).toMatchObject({ everywhere: true, tunnel: { via: null, following: false, tabChoice: 'direct' } })
    expect(info?.route).toBeUndefined()
    expect(asked).toEqual([])
  })

  it('says why a tunnel cannot be chosen, and that the settings could not be read, and that a private window is held to Nym', async () => {
    expect((await controllerFor(routesFor({ noProxy: true }), tabs(undefined)).tabInfoFor('t1'))?.tunnel?.blocked).toEqual({ socks5: 'no-proxy' })
    expect((await controllerFor(routesFor({ nymOff: true }), tabs(undefined)).tabInfoFor('t1'))?.tunnel?.blocked).toEqual({ nym: 'off' })
    expect((await controllerFor(routesFor({ unreadable: true }), tabs(undefined)).tabInfoFor('t1'))?.tunnel?.unreadable).toBe(true)
    expect((await controllerFor(routesFor(), tabs(undefined), 'nym').tabInfoFor('t1'))?.tunnelHeld).toBe('nym')
  })

  describe('while the tunnel settings cannot be read', () => {
    it('lights the tunnel every website takes for a tab with no choice, even with the whole browser off a tunnel, and reads that tunnel\'s profile', async () => {
      const info = await controllerFor(routesFor({ unreadable: true, unreadableProfile: 'nym', routeState: 'down' }), tabs(undefined)).tabInfoFor('t1')
      expect(info).toMatchObject({ tunnelKind: 'nym', route: 'down', nym: { state: 'ready' }, tunnel: { via: 'nym', following: true, unreadable: true } })
      expect(asked).toEqual(['orivon-tunnel-profile'])
    })

    it('takes the default tunnel\'s profile when it has an address, which is the proxy', async () => {
      const info = await controllerFor(routesFor({ unreadable: true, unreadableProfile: 'socks5', defaultKind: 'socks5' }), tabs(undefined)).tabInfoFor('t1')
      expect(info).toMatchObject({ tunnelKind: 'socks5', route: 'ok', tunnel: { via: 'socks5' } })
      expect(info?.nym).toBeUndefined()
      expect(asked).toEqual(['orivon-proxy-profile'])
    })

    it('does not say direct for a tab restored with a direct choice: its websites go where every website does', async () => {
      const info = await controllerFor(routesFor({ unreadable: true, unreadableProfile: 'socks5', defaultKind: 'socks5' }), tabs('direct')).tabInfoFor('t1')
      expect(info).toMatchObject({ tunnelKind: 'socks5', route: 'ok', tunnel: { via: 'socks5', tabChoice: 'direct', unreadable: true } })
      expect(asked).toEqual(['orivon-proxy-profile'])
    })

    it('keeps a tunnel the tab chose', async () => {
      const info = await controllerFor(routesFor({ unreadable: true, unreadableProfile: 'nym' }), tabs('socks5')).tabInfoFor('t1')
      expect(info).toMatchObject({ tunnelKind: 'socks5', tunnel: { via: 'socks5', tabChoice: 'socks5' } })
      expect(asked).toEqual(['orivon-proxy-profile'])
    })
  })

  it('gives the tab the tunnel asked for, and says whether it kept it', async () => {
    const set = tabs(undefined)
    const controller = controllerFor(routesFor(), set)
    expect(await controller.setTabTunnel('t1', 'nym')).toBe(true)
    expect(set.set).toHaveBeenLastCalledWith('t1', 'nym')
    expect(await controller.setTabTunnel('t1', 'socks5')).toBe(true)
    expect(set.choice()).toBe('socks5')
    const stuck = tabs(undefined, true)
    expect(await controllerFor(routesFor(), stuck).setTabTunnel('t1', 'nym'), 'the move could not be made, so the tab kept what it had').toBe(false)
  })

  it('takes the choice away when the lit switch is turned off while the whole browser is not on a tunnel, and sets direct while it is', async () => {
    const off = tabs('nym')
    expect(await controllerFor(routesFor(), off).setTabTunnel('t1', null)).toBe(true)
    expect(off.set).toHaveBeenLastCalledWith('t1', null)
    const everywhere = tabs('nym')
    expect(await controllerFor(routesFor({ everywhere: true }), everywhere).setTabTunnel('t1', null)).toBe(true)
    expect(everywhere.set).toHaveBeenLastCalledWith('t1', 'direct')
  })

  it('refuses a tunnel that is blocked or Nym while it is switched off, but always lets one go', async () => {
    const noProxy = tabs(undefined)
    expect(await controllerFor(routesFor({ noProxy: true }), noProxy).setTabTunnel('t1', 'socks5')).toBe(false)
    expect(noProxy.set).not.toHaveBeenCalled()
    const off = tabs('socks5')
    const controller = controllerFor(routesFor({ nymOff: true }), off)
    expect(await controller.setTabTunnel('t1', 'nym')).toBe(false)
    expect(await controller.setTabTunnel('t1', null)).toBe(true)
  })

  it('changes nothing while the tunnel settings cannot be read, in a private window held to Nym except to Nym, for a tab that is gone and while routes are not running', async () => {
    const unreadable = tabs(undefined)
    expect(await controllerFor(routesFor({ unreadable: true }), unreadable).setTabTunnel('t1', 'nym')).toBe(false)
    const held = tabs(undefined)
    const heldController = controllerFor(routesFor(), held, 'nym')
    expect(await heldController.setTabTunnel('t1', 'socks5')).toBe(false)
    expect(await heldController.setTabTunnel('t1', null)).toBe(false)
    expect(held.set).not.toHaveBeenCalled()
    expect(await heldController.setTabTunnel('t1', 'nym')).toBe(true)
    expect(await controllerFor(routesFor(), tabs(undefined)).setTabTunnel('gone', 'nym')).toBe(false)
    expect(await controllerFor(undefined, tabs(undefined)).setTabTunnel('t1', 'nym')).toBe(false)
    expect(unreadable.set).not.toHaveBeenCalled()
  })
})
