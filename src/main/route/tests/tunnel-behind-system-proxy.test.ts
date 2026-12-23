// A proxy of the system that comes while a tunnel runs: the tunnel's own connections were allowed when none applied, and would go on around it. Its sockets and its host end, so what it carried
// stops, and its next connection goes the way the system sends it (T20).
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cachingProxyProbe } from '../../../broker/transport/proxy-probe.js'
import { createRouteService } from '../route-service.js'
import type { HostsEnded, RouteServiceOptions } from '../route-service.js'
import { RouteStore } from '../route-store.js'
import { SNAPSHOT_ASK_TIMEOUT_MS, onSystemProxyAppliesChanged, setSystemProxyProbe, systemProxyAppliesNow, systemProxyChanged, systemProxyForApp } from '../system-proxy.js'
import { WAY_ASK_MS, systemUsesProxy, systemWayTo } from '../system-ways.js'
import { tunnelKeyOf } from '../tunnel-keys.js'

const X = 'integration:https://x.example#tunnel'
const Y = 'integration:https://y.example#tunnel'
const OTHER = 'integration:https://x.example#other'

const closers: Array<() => Promise<void>> = []
afterEach(async () => { for (const close of closers.splice(0)) await close() })

function world (real?: Pick<RouteServiceOptions, 'systemProxyApplies' | 'onSystemProxyChange'>) {
  let proxied = false
  const changed: Array<() => void> = []
  const ended: Array<{ readonly match: (principal: string) => boolean, readonly ends: HostsEnded }> = []
  const revoked: Array<(principal: string) => boolean> = []
  const store = new RouteStore(null)
  const routes = createRouteService({
    store, savedProxy: '', savedKind: 'nym', isolationSecret: new Uint8Array(32).fill(7),
    systemProxyApplies: () => proxied,
    onSystemProxyChange: (listener) => { changed.push(listener); return () => {} },
    ...real,
    integrationBroker: () => ({ revokeIntegrations: async (match) => { if (match !== undefined) revoked.push(match) } }),
    electron: { isApp: () => false, broker: () => undefined, sessionFor: () => ({ setProxy: async () => {}, closeAllConnections: async () => {} }), embedPartition: (origin) => `embed:${origin}`, allContents: () => [], onContentsCreated: () => {}, onLogin: () => {} }
  })
  closers.push(async () => { await routes.hub.dispose() })
  routes.onHostsMoved(async (match, ends) => { ended.push({ match, ends }) })
  routes.followThirdPartyTunnels({ on: () => [X, Y].map((principal) => ({ principal, name: principal, key: tunnelKeyOf(principal) })), endpoint: async () => { throw new Error('no server') }, onChange: () => () => {} })
  const clear = (): void => { ended.length = 0; revoked.length = 0 }
  clear()
  return {
    store,
    clear,
    setProxied: (next: boolean) => { proxied = next; for (const listener of changed) listener() },
    /** The principals of `asked` whose running host was ended, and whose sockets were. */
    stopped: (...asked: string[]) => ({
      hosts: asked.filter((principal) => ended.some(({ match, ends }) => ends === 'running' && match(principal))),
      sockets: asked.filter((principal) => revoked.some((match) => match(principal)))
    })
  }
}

describe('a tunnel whose own connections leave directly', () => {
  it('stops when a proxy of the system comes while it runs, with every connection it holds', () => {
    const { setProxied, stopped } = world()
    setProxied(true)
    expect(stopped(X, Y, OTHER)).toEqual({ hosts: [X, Y], sockets: [X, Y] })
  })

  it('is left alone when the proxy goes', () => {
    const { setProxied, stopped, clear } = world()
    setProxied(true)
    clear()
    setProxied(false)
    expect(stopped(X, Y, OTHER)).toEqual({ hosts: [], sockets: [] })
  })

  it('is told from one whose connections go through another tunnel, which is not around the proxy', () => {
    const { store, setProxied, stopped, clear } = world()
    store.setEntry('https://x.example', tunnelKeyOf(Y))
    clear()
    setProxied(true)
    expect(stopped(X, Y)).toEqual({ hosts: [Y], sockets: [Y] })
  })

  it('keeps running when one question about the proxy only runs into its limit, while nothing new is opened past a proxy, and stops when the next one does too', async () => {
    vi.useFakeTimers()
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      let hang = false
      setSystemProxyProbe(async () => hang ? await new Promise<string>(() => {}) : 'DIRECT')
      systemProxyAppliesNow()
      await vi.advanceTimersByTimeAsync(0)
      const { stopped } = world({ systemProxyApplies: () => systemProxyAppliesNow(), onSystemProxyChange: onSystemProxyAppliesChanged })
      hang = true
      systemProxyChanged()
      await vi.advanceTimersByTimeAsync(SNAPSHOT_ASK_TIMEOUT_MS)
      expect(stopped(X, Y), 'no answer is no proxy that came').toEqual({ hosts: [], sockets: [] })

      // What the broker asks before it opens anything new: for a site, for a datagram socket of an integration, and for one of its connections.
      const site = cachingProxyProbe(async (url) => await systemProxyForApp(url))('https://gateway.example:443/')
      const datagrams = systemUsesProxy()
      const connection = systemWayTo('93.184.216.34', 443)
      await vi.advanceTimersByTimeAsync(SNAPSHOT_ASK_TIMEOUT_MS / 2)
      await expect(site).resolves.toBe(true)
      await expect(datagrams, 'no socket is bound').resolves.toBe(true)
      expect(stopped(X, Y)).toEqual({ hosts: [], sockets: [] })

      await vi.advanceTimersByTimeAsync(SNAPSHOT_ASK_TIMEOUT_MS / 2)
      expect(stopped(X, Y)).toEqual({ hosts: [X, Y], sockets: [X, Y] })
      await vi.advanceTimersByTimeAsync(WAY_ASK_MS)
      await expect(connection, 'no answer is never a direct connection').resolves.toEqual({ kind: 'refused' })
    } finally {
      quiet.mockRestore()
      vi.useRealTimers()
      setSystemProxyProbe(undefined)
    }
  })
})
