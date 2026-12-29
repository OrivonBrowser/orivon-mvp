// The decision behind `udp.send.lan`: may this datagram go to a device on the person's own network?
// The grant names ports and no host, so what bounds the host is the class of the address
// (./address.ts's privateNetworkAddress) and nothing the app wrote.
//
// ANSWERS FOR AN ADDRESS, never for a name: a name is resolved only under `udp.send` (./connect.ts), which then asks
// `lanAuthorises` about each answer. Pure like the rest of this directory; the addresses that are a network's
// broadcast depend on this computer's interfaces and are injected (../adapters/network-broadcasts.ts).

import type { Pattern } from '../../contracts/index.js'
import { privateNetworkAddress } from './address.js'
import { MIN_UNPRIVILEGED_PORT } from './canonical-host.js'
import { parsePattern, parsePortSpec, portMatches } from './connect-patterns.js'
import { MAX_PATTERNS, preflightConnect } from './connect-preflight.js'
import { isReservedPort } from './reserved-ports.js'

/** NAT-PMP and PCP: one datagram here makes most home routers open a port of the person's network to the internet. */
const ROUTER_CONTROL_PORT = 5351

/**
 * Whether no `udp.send.lan` grant reaches `port`, however it is written. Below 1024 are the services that run a
 * network (DNS, DHCP, TFTP, SNMP, RIP), which peers and home devices do not use for app traffic.
 */
export function isClosedLanPort (port: number): boolean {
  return port < MIN_UNPRIVILEGED_PORT || port === ROUTER_CONTROL_PORT || isReservedPort(port)
}

export type LanPortRejection = 'unreadable' | 'privileged' | 'closed'

/** Why `pattern` may not be declared or asked for, or null when it may. A range may span a closed port, which it then skips. */
export function lanPortRejection (pattern: Pattern): LanPortRejection | null {
  const spec = parsePortSpec(pattern)
  if (spec === null) return 'unreadable'
  if (spec === 'any') return null
  if (spec.lo < MIN_UNPRIVILEGED_PORT) return 'privileged'
  return spec.lo === spec.hi && isClosedLanPort(spec.lo) ? 'closed' : null
}

/** Whether `address` is where one of this computer's networks delivers to every device at once. */
export type BroadcastCheck = (address: string) => boolean

/**
 * Whether the granted `ports` authorise a datagram to `address`:`port`. `isBroadcast` is undefined where nothing can
 * say, and then nothing is authorised.
 */
export function lanAuthorises (ports: readonly Pattern[], address: string, port: number, isBroadcast: BroadcastCheck | undefined): boolean {
  if (isBroadcast === undefined || !Array.isArray(ports) || ports.length > MAX_PATTERNS || isClosedLanPort(port)) return false
  if (!ports.some((spec) => typeof spec === 'string' && portMatches(spec, port))) return false
  const device = privateNetworkAddress(address)
  return device !== null && !isBroadcast(device)
}

/** Every check a requested host and port go through before a pattern is asked; it excludes no host by itself. */
const REQUEST_CHECKS_ONLY: readonly Pattern[] = ['*:*']
const REQUEST_CHECKS_PARSED = REQUEST_CHECKS_ONLY.map(parsePattern)

/** The one address to send to when `hostArg` is an address literal the grant authorises, or null: `udp.send` then decides. */
export function lanLiteral (ports: readonly Pattern[], hostArg: string, port: number, isBroadcast: BroadcastCheck | undefined): string | null {
  const request = preflightConnect(REQUEST_CHECKS_ONLY, hostArg, port, REQUEST_CHECKS_PARSED)
  if (!request.ok || !request.isLiteral) return null
  return lanAuthorises(ports, request.requested, port, isBroadcast) ? request.requested : null
}
