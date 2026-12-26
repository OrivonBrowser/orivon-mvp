// The node's sockets, as the WASI host's SocketNet over the page's `orivonIntegration.net`. The broker holds each connect, listen and datagram bind to the grants the person gave
// the package (public hosts, the declared loopback ports, the socket count). What the grants cannot say stays here, as the node's own rules: no more than 128 accepted connections, 4
// listeners and 64 addresses to a lookup, and datagrams only to and from a public resolver's port 53, where the grants name the two resolvers the node asks (`SWARM_RESOLVERS`: no wildcard reaches that port).
// `stop` ends the node: it closes what is open and makes every later call throw the host's termination, which unwinds the node at its next import.
import { socketNetOf } from 'orivon-shim/wasi-p2/addresses.js'
import type { SocketNet } from 'orivon-shim/wasi-p2/addresses.js'
import { WasiTerminated } from 'orivon-shim/wasi/termination.js'
import type { Handle, OrivonNet } from '../../../contracts/index.js'
import { fail } from '../../../broker/errors.js'
import { isNonPublicAddressLiteral } from '../../../broker/policy/address.js'
import { NODE_NET_LIMITS, limitNet, resolversOnly, watchPeers } from '../../../protocols/local-node/node-net-policy.js'
import type { NetLimits } from '../../../protocols/local-node/node-net-policy.js'

/** What the page's `orivonIntegration.net` gives the node: connect, listen, datagram bind and lookup. */
export type PageNet = Pick<OrivonNet, 'connect' | 'listen' | 'udpBind' | 'lookup'>

export interface StoppableNet {
  readonly net: SocketNet
  /** Closes every socket, listener and datagram socket the node holds; every later call ends the node. */
  readonly stop: () => Promise<void>
}

/**
 * The node's dials are to addresses its peers announce, so none reaches this computer or a home network: the browser would answer such a dial with a question to the person, which is for
 * the node they name themselves (`./own-node.ts` dials that one over the page's net, not this one).
 */
const publicOnly = (connect: SocketNet['connect']): SocketNet['connect'] => async (options) => {
  if (options.host === 'localhost' || isNonPublicAddressLiteral(options.host)) throw fail('denied', 'the Swarm node dials public addresses only')
  return await connect(options)
}

/** `noPeers` hears whether the node goes on with none of its peers reached (`watchPeers`). */
export function swarmNodeNet (net: PageNet, limits: NetLimits = NODE_NET_LIMITS, noPeers: (noneReached: boolean) => void = () => {}): StoppableNet {
  const base = socketNetOf(net)
  const limited = limitNet(watchPeers({ ...base, connect: publicOnly(base.connect), udpBind: async (options) => resolversOnly(await base.udpBind(options)) }, (noneReached) => { if (!stopped) noPeers(noneReached) }), limits)
  const open = new Set<Handle>()
  let stopped = false
  const alive = async <T extends Handle>(make: () => Promise<T>): Promise<T> => {
    if (stopped) throw new WasiTerminated('killed')
    const handle = await make()
    if (stopped) { await handle.close().catch(() => {}); throw new WasiTerminated('killed') }
    open.add(handle)
    void handle.closed.then(() => open.delete(handle), () => open.delete(handle))
    return handle
  }
  return {
    net: {
      connect: async (options) => await alive(async () => await limited.connect(options)),
      listen: async (options) => await alive(async () => await limited.listen(options)),
      udpBind: async (options) => await alive(async () => await limited.udpBind(options)),
      lookup: async (options) => {
        if (stopped) throw new WasiTerminated('killed')
        return await limited.lookup(options)
      }
    },
    stop: async () => {
      stopped = true
      await Promise.all([...open].map(async (handle) => { await handle.close().catch(() => {}) }))
    }
  }
}
