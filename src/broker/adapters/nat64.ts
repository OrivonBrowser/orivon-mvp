// A network with only IPv6 reaches IPv4 servers through a translator (NAT64), and its DNS server gives each name an
// address inside the translator's prefix (DNS64). An IPv4 address that arrives any other way (written in a peer's
// record, or answered by another DNS server) has no route there. This finds such a network and its prefix
// (RFC 7050), and writes an IPv4 address inside it. No Electron.

import { createSocket } from 'node:dgram'
import type { Socket } from 'node:dgram'
import { lookup } from 'node:dns/promises'
import { networkInterfaces } from 'node:os'
import type { NetworkInterfaceInfo } from 'node:os'
import { isIPv4 } from 'node:net'
import { isPublicUnicast } from '../policy/address.js'
import { parseIpv6 } from '../policy/address-parse.js'

/** The name whose only addresses are IPv4 ones, so an IPv6 address for it came from DNS64 (RFC 7050). */
export const IPV4_ONLY_NAME = 'ipv4only.arpa'
/** How long what was found is kept: a computer moves between networks while it runs. */
export const NAT64_KEEP_MS = 30_000
/** How long the routing table's answer is kept: a node asks at every dial, and listing the interfaces is slow on some systems. */
export const ROUTE_KEEP_MS = 5_000
/** A public address the routing table is asked about. A connected datagram socket sends nothing. */
const ROUTE_PROBE = '1.1.1.1'

/** Whether this computer has any IPv4 address beyond itself. One may lead nowhere: a container bridge or a virtual machine's adapter. */
export function hasOwnIpv4 (interfaces: NodeJS.Dict<NetworkInterfaceInfo[]>): boolean {
  return Object.values(interfaces).some((list) => (list ?? []).some((entry) => entry.family === 'IPv4' && !entry.internal && !entry.address.startsWith('169.254.')))
}

/**
 * The first 96 bits of a translated `ipv4only.arpa`, as `aaaa:bbbb:cccc:dddd:eeee:ffff`; undefined for an address that
 * is no translation of it. Only the 96-bit prefix, the one carriers and translators use, is known. A prefix that leads
 * to this network's own addresses is refused: whoever answers its DNS would choose where an approved address goes.
 */
export function prefixFrom (address: string): string | undefined {
  const bytes = parseIpv6(address)
  if (bytes === null || bytes[12] !== 192 || bytes[13] !== 0 || bytes[14] !== 0 || (bytes[15] !== 170 && bytes[15] !== 171)) return undefined
  const prefix = Array.from({ length: 6 }, (_, at) => (((bytes[at * 2] ?? 0) << 8) | (bytes[at * 2 + 1] ?? 0)).toString(16)).join(':')
  // 64:ff9b:1::/48 is set aside for translators a network runs itself (RFC 8215).
  return prefix.startsWith('64:ff9b:1:') || isPublicUnicast(`${prefix}:1.1.1.1`) ? prefix : undefined
}

/** `address` as it is reached through `prefix`: an IPv4 address goes inside it, anything else stays. */
export function translated (address: string, prefix: string | undefined): string {
  return prefix !== undefined && isIPv4(address) ? `${prefix}:${address}` : address
}

/** The IPv4 address a translated one stands for, or `address` itself. */
export function untranslated (address: string, prefix: string | undefined): string {
  const bytes = prefix === undefined ? null : parseIpv6(address)
  const start = prefix === undefined ? null : parseIpv6(`${prefix}:0.0.0.0`)
  if (bytes === null || start === null || !start.subarray(0, 12).every((byte, at) => bytes[at] === byte)) return address
  return bytes.subarray(12).join('.')
}

/** Whether the routing table has a way to a public IPv4 address. Any failure but "no route" counts as one. */
export async function routesIpv4 (open: () => Socket = () => createSocket('udp4')): Promise<boolean> {
  return await new Promise((done) => {
    const socket = open()
    let ended = false
    const end = (routed: boolean): void => {
      if (ended) return
      ended = true
      try { socket.close() } catch { /* never bound */ }
      done(routed)
    }
    // Node reports a failed bind, with no descriptor or port left, as an event and not to the callback: unheard, it would end the process.
    socket.on('error', () => { end(true) })
    try {
      // Node passes the error to the callback, which its types do not say.
      socket.connect(53, ROUTE_PROBE, ((error?: NodeJS.ErrnoException) => { end(!['ENETUNREACH', 'EHOSTUNREACH', 'EADDRNOTAVAIL'].includes(error?.code ?? '')) }) as () => void)
    } catch {
      end(true)
    }
  })
}

export interface Nat64Deps {
  readonly interfaces: () => NodeJS.Dict<NetworkInterfaceInfo[]>
  readonly routesIpv4: () => Promise<boolean>
  /** The system resolver's IPv6 addresses for a name. */
  readonly lookup6: (name: string) => Promise<readonly string[]>
  readonly now: () => number
}

const REAL_DEPS: Nat64Deps = {
  interfaces: networkInterfaces,
  routesIpv4,
  lookup6: async (name) => (await lookup(name, { all: true, family: 6 })).map((answer) => answer.address),
  now: Date.now
}

/**
 * The translator's prefix when this computer has no way to an IPv4 address of its own, and undefined everywhere else,
 * with no lookup there. The 464XLAT translator some systems run is such a way.
 */
export function createNat64 (deps: Nat64Deps = REAL_DEPS): () => Promise<string | undefined> {
  let found: { readonly prefix: Promise<string | undefined>, readonly until: number } | undefined
  let route: { readonly has: Promise<boolean>, readonly until: number } | undefined
  return async () => {
    if (route === undefined || route.until <= deps.now()) {
      route = { has: hasOwnIpv4(deps.interfaces()) ? deps.routesIpv4() : Promise.resolve(false), until: deps.now() + ROUTE_KEEP_MS }
    }
    if (await route.has) {
      found = undefined
      return undefined
    }
    if (found === undefined || found.until <= deps.now()) {
      const prefix = deps.lookup6(IPV4_ONLY_NAME).then(
        (addresses) => addresses.map(prefixFrom).find((one) => one !== undefined),
        () => undefined
      )
      found = { prefix, until: deps.now() + NAT64_KEEP_MS }
    }
    return await found.prefix
  }
}
