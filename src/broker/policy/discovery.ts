// What `udp.discovery` reaches (contracts/datagram.ts's `UdpMulticast`): which
// groups may be joined and sent to, which destinations are a broadcast, which
// ports may be shared, and which network cards take part. Pure.
//
// A GROUP STAYS LOCAL by two rules together: only the ranges a router does not
// forward by default are accepted, and a datagram to a group a router may
// forward carries a low hop limit.

import { LIMITS } from '../../contracts/index.js'
import { canonicalAddress, classifyAddress } from './address.js'
import { parseIpv4, parseIpv6 } from './address-parse.js'
import { reachableCards } from './local-addresses.js'
import type { InterfaceTable, ReachableCard } from './local-addresses.js'

/**
 * The only ports a socket may share: SSDP, WS-Discovery, multicast DNS,
 * BitTorrent local peer discovery and Syncthing's. What reaches them is
 * discovery traffic, so sharing one can take no program's other datagrams.
 */
export const DISCOVERY_PORTS: ReadonlySet<number> = new Set([1900, 3702, 5353, 6771, 21027])

const LIMITED_BROADCAST = '255.255.255.255'

export interface Group {
  readonly family: 'IPv4' | 'IPv6'
  /** Never forwarded by a router, whatever a datagram's hop limit says. */
  readonly linkOnly: boolean
}

/** Whether `address` is a multicast literal, in any scope; a `%zone` is ignored. */
export function isMulticast (address: string): boolean {
  return classifyAddress(address.split('%')[0] ?? '') === 'multicast'
}

/**
 * The group `address` names, when it stays on the local network: null for one
 * that reaches further, undefined for what is not a multicast literal written
 * without a zone.
 */
export function localGroup (address: string): Group | null | undefined {
  if (address.includes('%') || classifyAddress(address) !== 'multicast') return undefined
  const v4 = parseIpv4(address)
  if (v4 !== null) {
    if (canonicalAddress(address) !== address) return undefined
    const top = v4 >>> 24
    const block = v4 >>> 8
    if (block !== 0xe00000 && block !== 0xe00001 && top !== 232 && top !== 239) return null
    return { family: 'IPv4', linkOnly: block === 0xe00000 }
  }
  const bytes = parseIpv6(address)
  // An IPv4-mapped spelling of a group is not one an IPv6 socket can use.
  if (bytes === null || bytes[0] !== 0xff) return undefined
  const scope = (bytes[1] ?? 0) & 0x0f
  if (scope < 1 || scope > 5) return null
  return { family: 'IPv6', linkOnly: scope <= 2 }
}

/** Whether `address` is the limited broadcast address or the directed one of a network this computer is on. */
export function isBroadcast (address: string, interfaces: InterfaceTable): boolean {
  if (address === LIMITED_BROADCAST) return true
  return reachableCards(interfaces).some((card) => card.broadcasts.includes(address))
}

/** Whether a datagram to `group` may carry `ttl`. */
export function hopLimitStaysLocal (group: Group, ttl: number | undefined): boolean {
  return ttl === undefined || group.linkOnly || ttl <= LIMITS.maxRoutedMulticastHops
}

/** The cards `address` names, or every card when it names none; empty when no card holds it. */
export function cardsFor (interfaces: InterfaceTable, address: string | undefined): readonly ReachableCard[] {
  const cards = reachableCards(interfaces)
  return address === undefined ? cards : cards.filter((card) => card.addresses.some((entry) => entry.address === address))
}

/**
 * What the system takes to mean `card` for a socket of `family`, or undefined
 * where the card has nothing to name it by: its own IPv4 address, or for IPv6
 * a zone, which Windows writes as the card's index and others as its name.
 */
export function cardArgument (card: ReachableCard, family: 'IPv4' | 'IPv6', platform: NodeJS.Platform = process.platform): string | undefined {
  if (family === 'IPv4') return card.addresses.find((entry) => entry.family === 'IPv4')?.address
  if (platform !== 'win32') return `::%${card.name}`
  return card.scopeid === undefined ? undefined : `::%${String(card.scopeid)}`
}

/** Whether `address` is an ordinary unicast literal of `family`: what a source-specific membership names. */
export function isSourceAddress (address: string, family: 'IPv4' | 'IPv6'): boolean {
  if (address.includes('%') || (family === 'IPv4') !== (parseIpv4(address) !== null)) return false
  const kind = classifyAddress(address)
  return kind === 'private' || kind === 'public' || kind === 'link-local'
}
