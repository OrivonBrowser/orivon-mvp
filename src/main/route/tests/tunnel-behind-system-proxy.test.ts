// A proxy of the system that comes while a tunnel runs: the tunnel's own connections were allowed when none applied, and would go on around it. Its sockets and its host end, so what it carried
// stops, and its next connection is the broker's to refuse (T20).
import { afterEach, describe, expect, it } from 'vitest'
import { createRouteService } from '../route-service.js'
import type { HostsEnded } from '../route-service.js'
import { RouteStore } from '../route-store.js'
import { tunnelKeyOf } from '../tunnel-keys.js'

const X = 'integration:https://x.example#tunnel'
const Y = 'integration:https://y.example#tunnel'
const OTHER = 'integration:https://x.example#other'

const closers: Array<() => Promise<void>> = []
afterEach(async () => { for (const close of closers.splice(0)) await close() })

function world () {
  let proxied = false
  const changed: Array<() => void> = []
  const ended: Array<{ readonly match: (principal: string) => boolean, readonly ends: HostsEnded }> = []
  const revoked: Array<(principal: string) => boolean> = []
  const store = new RouteStore(null)
  const routes = createRouteService({
    store, savedProxy: '', savedKind: 'nym', isolationSecret: new Uint8Array(32).fill(7),
    systemProxyApplies: () => proxied,
    onSystemProxyChange: (listener) => { changed.push(listener); return () => {} },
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
})
