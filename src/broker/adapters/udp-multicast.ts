// The multicast half of a bound UDP socket (../broker-contracts.ts's
// `BoundMulticast`), over the one or two `dgram` sockets ./udp-adapter.ts
// bound. It decides nothing: which group, card and destination are allowed is
// the broker's. Every call throws the system's own error.

import type { Socket as DgramSocket } from 'node:dgram'
import type { BoundMulticast } from '../broker-contracts.js'

type Family = 'IPv4' | 'IPv6'

export function multicastOf (sockets: readonly DgramSocket[]): BoundMulticast {
  const familyOf = (socket: DgramSocket): Family => socket.address().family === 'IPv6' ? 'IPv6' : 'IPv4'
  const byFamily = new Map<Family, DgramSocket>(sockets.map((socket) => [familyOf(socket), socket]))
  const of = (family: Family): DgramSocket => {
    const socket = byFamily.get(family)
    if (socket === undefined) throw Object.assign(new Error(`no ${family} socket is bound`), { code: 'EAFNOSUPPORT' })
    return socket
  }
  return {
    families: [...byFamily.keys()],
    join: (family, group, card, source) => {
      if (source === undefined) of(family).addMembership(group, card)
      else of(family).addSourceSpecificMembership(source, group, card)
    },
    leave: (family, group, card, source) => {
      if (source === undefined) of(family).dropMembership(group, card)
      else of(family).dropSourceSpecificMembership(source, group, card)
    },
    setInterface: (family, card) => { of(family).setMulticastInterface(card) },
    setLoopback: (on) => { for (const socket of byFamily.values()) socket.setMulticastLoopback(on) },
    allowBroadcast: () => { byFamily.get('IPv4')?.setBroadcast(true) }
  }
}
