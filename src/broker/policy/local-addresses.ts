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
import { classifyAddress } from './address.js'
import { parseIpv6 } from './address-parse.js'

/** The part of `os.NetworkInterfaceInfo` this reads. */
export interface InterfaceAddress {
  readonly address: string
  readonly family: string
  readonly internal: boolean
  readonly mac: string
  readonly netmask: string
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

export function reachableAddresses (interfaces: InterfaceTable): readonly LookupAddress[] {
  const found = new Map<string, LookupAddress>()
  for (const [name, entries] of Object.entries(interfaces)) {
    if (VIRTUAL_UNIX.test(name) || VIRTUAL_WINDOWS.test(name)) continue
    for (const entry of entries ?? []) {
      if (entry.internal || entry.mac === '00:00:00:00:00:00' || entry.address.includes('%')) continue
      const family = entry.family === 'IPv4' ? 'IPv4' : entry.family === 'IPv6' ? 'IPv6' : undefined
      if (family === undefined) continue
      if (family === 'IPv4' ? reachableIpv4(entry) : reachableIpv6(entry.address)) found.set(entry.address, { address: entry.address, family })
    }
  }
  return [...found.values()].slice(0, MAX_ADDRESSES)
}
