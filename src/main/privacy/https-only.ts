// The "always use secure connections" decision: which plain-HTTP address is
// upgraded to HTTPS, and which is left alone because HTTPS could never work
// there or is already answered some other way. Pure: no `electron` import.
import { ADDRESSES } from '../../protocols/address.js'
import { NAME_FORMS } from '../../protocols/name-forms.js'
import { HOME_NETWORK_SUFFIXES } from '../../protocols/reserved-names.js'

/** Name endings no public certificate can cover: a network's own names, the reserved ones and those routers and
 * companies use that were never delegated (`.home`, `.corp`). */
const LOCAL_SUFFIXES = HOME_NETWORK_SUFFIXES.map((suffix) => `.${suffix}`)

function ipv4Octets (host: string): number[] | null {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host)
  if (match === null) return null
  const octets = match.slice(1).map(Number)
  return octets.every((octet) => octet <= 255) ? octets : null
}

function isPrivateIpv4 (octets: readonly number[]): boolean {
  const [a = 0, b = 0] = octets
  return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)
}

/** `[::ffff:c0a8:1]` is the IPv4 address 192.168.0.1 written in IPv6; the URL parser always writes it in hex. */
function mappedIpv4 (inner: string): number[] | null {
  const match = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(inner)
  if (match === null) return null
  const high = parseInt(match[1] ?? '', 16)
  const low = parseInt(match[2] ?? '', 16)
  return [high >> 8, high & 255, low >> 8, low & 255]
}

/** Loopback, unspecified, unique-local (fc00::/7) and link-local (fe80::/10) IPv6 addresses, and IPv4 ones inside an IPv6 address. */
function isPrivateIpv6 (inner: string): boolean {
  if (inner === '::1' || inner === '::') return true
  const mapped = mappedIpv4(inner)
  if (mapped !== null) return isPrivateIpv4(mapped)
  return /^f[cd][0-9a-f]{2}:/.test(inner) || /^fe[89ab][0-9a-f]:/.test(inner)
}

/** The address of this computer or of its own network: HTTPS cannot be expected there, and a developer's server is on it. */
export function isLocalOrPrivateHost (hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, '')
  if (host === 'localhost' || host.endsWith('.localhost')) return true
  if (host.startsWith('[') && host.endsWith(']')) return isPrivateIpv6(host.slice(1, -1))
  const octets = ipv4Octets(host)
  if (octets !== null) return isPrivateIpv4(octets)
  return !host.includes('.') || LOCAL_SUFFIXES.some((suffix) => host.endsWith(suffix))
}

/**
 * The `https:` address for an `http:` one, or null when it stays as it is: not
 * an `http:` address, a local or private host, a name under a domain found for a proxy (`isFoundHost`: the proxy that resolves it carries the
 * connection, and such a site seldom holds a public certificate), a name the launch maps to the
 * verifier (not a name a resolver is put above the engine for since: a site there is upgraded, as the front answers its plain http with a refusal or over an address; a name written with a sign is not among them, since it opens over plain http), or a host `exempt` names (the person's own "continue" answers and
 * this run's developer names). An explicit port is kept: port 443 is usually a
 * different service from the one the address names, so a port that speaks no
 * TLS ends in the warning sheet rather than loading in plain text unasked.
 */
export function upgradeTarget (url: string, exempt: (host: string) => boolean, isFoundHost: (host: string) => boolean = () => false): string | null {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return null
  }
  if (parsed.protocol !== 'http:') return null
  const host = parsed.hostname.toLowerCase().replace(/\.$/, '')
  if (host === '' || isLocalOrPrivateHost(host) || (ADDRESSES.namesOfTheVerifier(host) && !NAME_FORMS.holds(host)) || exempt(host)) return null
  if (isFoundHost(host)) return null
  parsed.protocol = 'https:'
  return parsed.href
}
