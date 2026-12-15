// Whether a request's address is a port one of Orivon's own loopback listeners holds (a local node's, the verifier's, an integration's, a route front's), on any spelling of
// the computer's own address a page can write and on the names an operating system's hosts file ships for it. Pure: the Electron half is
// local-node-port-gate.ts, which registers the check on every session the web-request owner covers. A DNS name an
// attacker points at 127.0.0.1, or a name an administrator added to the hosts file, is not decided here: a request's address is known only
// after it connects, and docs/architecture/security-model.md T12 names that residual.

import { canonicalAddress } from '../../broker/policy/address.js'

/** `localhost` and every name under it, with or without the dots that end a name: the system answers all of them with loopback. */
const LOCALHOST_NAME = /(?:^|\.)localhost\.*$/i

/** The other names the hosts files that Fedora, RHEL, CentOS and Debian ship give to 127.0.0.1 and `::1`, which need no DNS answer to reach this computer. */
const HOSTS_FILE_NAMES: ReadonlySet<string> = new Set([
  'localhost4', 'localhost6', 'localhost.localdomain', 'localhost4.localdomain4', 'localhost6.localdomain6', 'ip6-localhost', 'ip6-loopback'
])

/**
 * The addresses refused, once an IPv4-mapped IPv6 literal is read as the IPv4 address it maps: 127.0.0.1, where Orivon's own nodes listen; 0.0.0.0, which a
 * connection reaches as the computer's own address; and `::1`, the other address `localhost` names. The rest of 127.0.0.0/8 and `::` reach no listener of
 * theirs, which bind 127.0.0.1 alone.
 */
const REFUSED_ADDRESSES: ReadonlySet<string> = new Set(['127.0.0.1', '0.0.0.0', '::1'])

/** Whether a route front listens on `port`: asked of the one port a request names, because the fronts are looked up by port and never listed. */
export type FrontPortTest = (port: number) => boolean

/** True for a host that names this computer's own address, on whichever spelling the URL gives it. */
function namesThisComputer (hostname: string): boolean {
  if (LOCALHOST_NAME.test(hostname) || HOSTS_FILE_NAMES.has(hostname.toLowerCase().replace(/\.+$/, ''))) return true
  const address = canonicalAddress(hostname)
  return address !== null && REFUSED_ADDRESSES.has(address.replace(/^::ffff:(?=\d+\.\d+\.\d+\.\d+$)/, ''))
}

/** Whether a route front holds `port`; a question that cannot be answered says yes, so the request is refused and never let through unasked. */
function frontHolds (front: FrontPortTest, port: number): boolean {
  try {
    return front(port)
  } catch {
    return true
  }
}

/** The URL of a request to one of `ports`, or to a port `front` says a route front holds at a name of this computer, or undefined when it names none: the test that runs before the host is looked at. */
function toHeldPort (url: string, ports: ReadonlySet<number>, front: FrontPortTest | undefined): URL | undefined {
  if (ports.size === 0 && front === undefined) return undefined
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return undefined
  }
  if (parsed.port === '') return undefined
  const port = Number(parsed.port)
  if (ports.has(port)) return parsed
  return front !== undefined && namesThisComputer(parsed.hostname) && frontHolds(front, port) ? parsed : undefined
}

/** True for a URL that names one of `ports` on any host, or a port of a route front at a name of this computer: the filter in front of the host decision. Only a port a request to this computer names is put to the fronts. */
export function requestsHeldPort (url: string, ports: ReadonlySet<number>, front?: FrontPortTest): boolean {
  return toHeldPort(url, ports, front) !== undefined
}

/** True for a URL that names a loopback address on one of `ports`, or on a port of a route front. */
export function reachesLocalNode (url: string, ports: ReadonlySet<number>, front?: FrontPortTest): boolean {
  const parsed = toHeldPort(url, ports, front)
  return parsed !== undefined && namesThisComputer(parsed.hostname)
}

/**
 * Whether the host of `url` is a name of this computer: the only requests `reachesLocalNode` can cancel, whatever ports are held. A URL that does not parse names none, as
 * `reachesLocalNode` passes it. A gate that cannot read its ports asks this to tell the requests its answer depends on from the rest.
 */
export function namesThisComputerAt (url: string): boolean {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return false
  }
  return namesThisComputer(parsed.hostname)
}
