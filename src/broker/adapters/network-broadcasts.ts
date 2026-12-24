// `CreateBrokerOptions['isNetworkBroadcast']` over this computer's real interfaces: the two addresses of each IPv4
// network it is on that are not one device. The last one is the directed broadcast, which every device of the network
// receives; the first is the network itself, which older systems treat the same way.

import { networkInterfaces } from 'node:os'
import type { BroadcastCheck } from '../policy/lan-send.js'
import { parseIpv4 } from '../policy/address-parse.js'

/**
 * How long one reading of the interfaces is used. The check runs per datagram and reading them is a system call. A
 * network joined since then is caught by the system meanwhile: no socket here sets SO_BROADCAST, so a send to a
 * broadcast address it knows is refused.
 */
const READING_MS = 5_000

interface InterfaceAddress { readonly family: string, readonly address: string, readonly netmask: string }

export interface NetworkBroadcastSources {
  readonly interfaces?: () => Readonly<Record<string, readonly InterfaceAddress[] | undefined>>
  readonly now?: () => number
}

/** The first and last address of the network `address`/`netmask`, or none for a link of one or two addresses, which has no broadcast (RFC 3021). */
function edgesOf ({ family, address, netmask }: InterfaceAddress): readonly number[] {
  if (family !== 'IPv4') return []
  const own = parseIpv4(address)
  const mask = parseIpv4(netmask)
  if (own === null || mask === null) return []
  const hosts = ~mask >>> 0
  return hosts <= 1 ? [] : [(own & mask) >>> 0, (own | hosts) >>> 0]
}

/** Answers true when the interfaces cannot be read: what cannot be told apart from a broadcast is not sent to. */
export function networkBroadcastCheck ({ interfaces = networkInterfaces, now = Date.now }: NetworkBroadcastSources = {}): BroadcastCheck {
  let edges: ReadonlySet<number> | undefined
  let readAt = Number.NEGATIVE_INFINITY
  return (address) => {
    const at = now()
    if (edges === undefined || at - readAt >= READING_MS || at < readAt) {
      try {
        edges = new Set(Object.values(interfaces()).flatMap((list) => (list ?? []).flatMap(edgesOf)))
      } catch {
        edges = undefined
        return true
      }
      readAt = at
    }
    const value = parseIpv4(address)
    return value !== null && edges.has(value)
  }
}
