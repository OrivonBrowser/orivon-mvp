// The sockets a host on one route is given: the broker's own, with the loopback rule of its route and the listeners it opens held for that route. Plain TypeScript, no Electron.
import { fail } from '../../broker/errors.js'
import type { Broker } from '../../broker/broker-contracts.js'
import type { LoopbackRule, RouteLabel } from './route-instances.js'

/** What a host's `net` bridge asks of the sockets. */
export type RouteNet = Pick<Broker['net'], 'connect' | 'connectSecure' | 'lookup' | 'udpBind' | 'listen' | 'listenSecure'>

/**
 * The sockets of a host on `label`. A listener, stream or datagram, and a datagram socket that receives, is refused on a tunnel's route the nodes do not run through (`LoopbackRule.mayListen`: nothing there
 * is a node, and a socket that takes a local port could start one), and one a host does open holds its local port for its route until it closes.
 */
export function routeNet (live: () => RouteNet, label: RouteLabel, rule: Pick<LoopbackRule, 'hold' | 'mayListen'>): RouteNet {
  const mayListen = (): void => {
    if (!rule.mayListen(label)) throw fail('denied', 'a listener is not allowed on a tunnel the nodes do not run through')
  }
  const holding = <S extends { readonly localPort: number, onUnlink: (listener: () => void) => void }>(socket: S): S => {
    socket.onUnlink(rule.hold(label, socket.localPort))
    return socket
  }
  return {
    connect: async (...args) => await live().connect(...args),
    connectSecure: async (...args) => await live().connectSecure(...args),
    lookup: async (...args) => await live().lookup(...args),
    udpBind: async (...args) => { mayListen(); return holding(await live().udpBind(...args)) },
    listen: async (...args) => { mayListen(); return holding(await live().listen(...args)) },
    listenSecure: async (...args) => { mayListen(); return holding(await live().listenSecure(...args)) }
  }
}
