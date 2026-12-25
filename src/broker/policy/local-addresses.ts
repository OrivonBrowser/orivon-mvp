// Which of this computer's addresses `orivon.net.localAddresses` tells a site:
// the ones a peer on the local network could use, and nothing that names the
// hardware or says the person runs a VPN. Pure, over the table
// `os.networkInterfaces` gives.
//
// WHAT THE SYSTEM LETS BE TOLD APART. A tunnel on Linux and macOS has no
// hardware address (all zeros), which covers most VPNs; a virtual card, and a
// VPN adapter on Windows, is known only by its name. A temporary IPv6 address
// cannot be told from a stable one. A card or a tunnel that neither test
// knows is listed.

import type { LookupAddress } from '../../contracts/index.js'
import { canonicalAddress, carriedIpv4, classifyAddress, formatIpv4 } from './address.js'
import { parseIpv4, parseIpv6 } from './address-parse.js'

/** The part of `os.NetworkInterfaceInfo` this reads. */
export interface InterfaceAddress {
  readonly address: string
  readonly family: string
  readonly internal: boolean
  readonly mac: string
  readonly netmask: string
  /** IPv6 only: the card's index where the address is link-local, else 0. */
  readonly scopeid?: number
}

/** `os.networkInterfaces()`'s shape: card name to its addresses. */
export type InterfaceTable = Readonly<Record<string, readonly InterfaceAddress[] | undefined>>

/** Far above what a computer holds, so a strange one cannot make the answer unbounded. */
const MAX_ADDRESSES = 32

/** Names Linux and macOS give tunnels, containers' and virtual machines' cards. `br-<12 hex>` is Docker's; a plain `br0` may be the real network. */
const VIRTUAL_UNIX = /^(tun|tap|utun|wg|ppp|ipsec|gif|stf|awdl|llw|anpi|tailscale|zt|nordlynx|proton|mullvad|docker|br-[0-9a-f]{12}|veth|virbr|vmnet|vboxnet|vnic|bridge\d{3}|cni|flannel|cali|lxc|lxd)/i
/** Words in the names Windows shows for the same. */
const VIRTUAL_WINDOWS = /vpn|wireguard|wintun|tailscale|zerotier|nordlynx|mullvad|warp|tap-|vethernet|vmware|virtualbox|hyper-v|loopback|npcap/i

function reachableIpv4 (entry: InterfaceAddress): boolean {
  // A mask of one address is a point-to-point link, not a network with peers.
  const kind = classifyAddress(entry.address)
  return (kind === 'private' || kind === 'public') && entry.netmask !== '255.255.255.255'
}

function reachableIpv6 (address: string): boolean {
  const bytes = parseIpv6(address)
  if (bytes === null) return false
  const kind = classifyAddress(address)
  if (kind !== 'private' && kind !== 'public') return false
  // Global unicast (2000::/3) or unique local (fc00::/7); 6to4 is a tunnel, and a mapped or translated IPv4 address is not an IPv6 one.
  const first = bytes[0] ?? 0
  if (!((first & 0xe0) === 0x20 || (first & 0xfe) === 0xfc)) return false
  if (first === 0x20 && bytes[1] === 0x02) return false
  // An interface identifier built from the hardware address (EUI-64) has ff:fe in its middle.
  return !(bytes[11] === 0xff && bytes[12] === 0xfe)
}

/** A network card a peer on the local network is reached through, with the addresses of it that are told. */
export interface ReachableCard {
  readonly name: string
  readonly addresses: readonly LookupAddress[]
  /** The card's index, where an address of it says one. */
  readonly scopeid: number | undefined
  /** The directed broadcast address of each IPv4 network told. */
  readonly broadcasts: readonly string[]
}

/** `address` with every bit outside `netmask` set; none for a mask that leaves fewer than two host bits. */
function directedBroadcast (address: string, netmask: string): string | undefined {
  const host = parseIpv4(address)
  const mask = parseIpv4(netmask)
  if (host === null || mask === null || (~mask >>> 0) < 3) return undefined
  return formatIpv4((host | ~mask) >>> 0)
}

export function reachableCards (interfaces: InterfaceTable): readonly ReachableCard[] {
  const cards: ReachableCard[] = []
  for (const [name, entries] of Object.entries(interfaces)) {
    if (VIRTUAL_UNIX.test(name) || VIRTUAL_WINDOWS.test(name)) continue
    const addresses: LookupAddress[] = []
    const broadcasts: string[] = []
    for (const entry of entries ?? []) {
      if (entry.internal || entry.mac === '00:00:00:00:00:00' || entry.address.includes('%')) continue
      const family = entry.family === 'IPv4' ? 'IPv4' : entry.family === 'IPv6' ? 'IPv6' : undefined
      if (family === undefined) continue
      if (!(family === 'IPv4' ? reachableIpv4(entry) : reachableIpv6(entry.address))) continue
      addresses.push({ address: entry.address, family })
      const broadcast = family === 'IPv4' ? directedBroadcast(entry.address, entry.netmask) : undefined
      if (broadcast !== undefined) broadcasts.push(broadcast)
    }
    const scopeid = entries?.find((entry) => (entry.scopeid ?? 0) > 0)?.scopeid
    if (addresses.length > 0) cards.push({ name, addresses, scopeid, broadcasts })
  }
  return cards
}

export function reachableAddresses (interfaces: InterfaceTable): readonly LookupAddress[] {
  const found = new Map<string, LookupAddress>()
  for (const card of reachableCards(interfaces)) {
    for (const entry of card.addresses) found.set(entry.address, entry)
  }
  return [...found.values()].slice(0, MAX_ADDRESSES)
}

/** Whether an address is this computer's own, or a neighbour's on a network one of its cards is on. */
export type NearAddress = (address: string) => boolean

/** A shorter IPv6 prefix than this is no home or office network, and a tunnel that claims everything would refuse it all. */
const MIN_ON_LINK_PREFIX = 48

function prefixLength (netmask: Uint8Array): number {
  let length = 0
  for (const byte of netmask) {
    for (let bit = 7; bit >= 0; bit--) {
      if ((byte & (1 << bit)) === 0) return length
      length++
    }
  }
  return length
}

function samePrefix (a: Uint8Array, b: Uint8Array, length: number): boolean {
  for (let i = 0; i < length; i++) {
    const bit = 1 << (7 - (i % 8))
    if (((a[i >> 3] ?? 0) & bit) !== ((b[i >> 3] ?? 0) & bit)) return false
  }
  return true
}

/**
 * The addresses the range table calls public but that are not out on the internet: every address a card of this
 * computer holds, and every global IPv6 address inside the network such an address is on. `address` is canonical.
 * The router's own public IPv4 address is on no card, so nothing here knows it.
 */
export function onThisNetwork (interfaces: InterfaceTable): NearAddress {
  const held = new Set<string>()
  const links: Array<{ readonly bytes: Uint8Array, readonly length: number }> = []
  for (const entries of Object.values(interfaces)) {
    for (const entry of entries ?? []) {
      const address = canonicalAddress(entry.address.split('%')[0] ?? '')
      if (address === null) continue
      held.add(address)
      const bytes = parseIpv6(address)
      const mask = parseIpv6(entry.netmask)
      if (bytes === null || mask === null || classifyAddress(address) !== 'public') continue
      const length = prefixLength(mask)
      if (length >= MIN_ON_LINK_PREFIX) links.push({ bytes, length })
    }
  }
  return (address) => {
    const carried = carriedIpv4(address)
    if (held.has(address) || (carried !== undefined && held.has(carried))) return true
    const bytes = parseIpv6(address)
    return bytes !== null && links.some((link) => samePrefix(bytes, link.bytes, link.length))
  }
}
