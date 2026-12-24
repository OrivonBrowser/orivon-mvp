// A network node's direct dials and datagrams on a network with only IPv6 (./nat64.ts). A peer's record, a resolver the node names by
// address and a DNS-over-HTTPS answer all carry IPv4 addresses that have no route there, so each is dialled inside the translator's prefix.
// The broker judges the address as written, before this changes it, and the node is told the address it asked for: its sockets are IPv4 ones.

import { createNat64, translated, untranslated } from './nat64.js'
import type { Bind, BoundUdpSocket, Dial } from '../broker-contracts.js'
import type { Datagram } from '../../contracts/index.js'

export function throughNat64 (dial: Dial, prefixNow: () => Promise<string | undefined> = createNat64()): Dial {
  return async (addresses, port, signal, localPort) => {
    const from = localPort === undefined ? [] as const : [localPort] as const
    const prefix = await prefixNow()
    if (prefix === undefined) return await dial(addresses, port, signal, ...from)
    const dialed = await dial(addresses.map((address) => translated(address, prefix)), port, signal, ...from)
    const asked = untranslated(dialed.remoteAddress, prefix)
    return asked === dialed.remoteAddress ? dialed : { ...dialed, remoteAddress: asked, localAddress: '0.0.0.0' }
  }
}

/**
 * A node's datagram socket: an IPv6 one where there is a translator, which the node sees as the IPv4 socket it asked
 * for, sending to and hearing from the IPv4 addresses as written. A bind that names IPv6, one address or a shared port
 * is opened as asked: its holder sees which addresses it has.
 */
export function bindThroughNat64 (bind: Bind, bind6: Bind, prefixNow: () => Promise<string | undefined> = createNat64()): Bind {
  return async (ranges, signal, scope, taken, family = 'ipv4', ownsIpv4, address, reuseAddress) => {
    if (family !== 'ipv4' || address !== undefined || reuseAddress === true) return await bind(ranges, signal, scope, taken, family, ownsIpv4, address, reuseAddress)
    const prefix = await prefixNow()
    if (prefix === undefined) return await bind(ranges, signal, scope, taken)
    const bound = await bind6(ranges, signal, scope, taken)
    const readable = bound.readable.pipeThrough(new TransformStream<Datagram, Datagram>({
      transform: (datagram, controller) => {
        const address = untranslated(datagram.address, prefix)
        controller.enqueue(address === datagram.address ? datagram : { ...datagram, address, family: 'IPv4' })
      }
    }, { highWaterMark: 1 }, { highWaterMark: 0 }))
    const wrapped: BoundUdpSocket = {
      readable,
      send: async (datagram) => await bound.send({ ...datagram, address: translated(datagram.address, prefix) }),
      localAddress: '0.0.0.0',
      localPort: bound.localPort,
      get droppedInbound () { return bound.droppedInbound },
      destroy: async (reason) => { await bound.destroy(reason) }
    }
    return wrapped
  }
}
