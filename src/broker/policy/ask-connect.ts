// What an integration that declares `askConnect` (contracts/manifest-net.ts) may be asked at use: the one `host:port` a connection
// names that nothing it holds covers. Pure, no I/O. The question to the person, and the grant a yes writes, are
// ../../main/consent/ask-connect.ts's; this file says only WHEN a question may be put and WHAT it names, so a page can never make
// the browser ask for more than one exact address.
//
// THE ASKED PATTERN IS THE REQUEST ITSELF AND NOTHING WIDER: the host the page named (normalised as every connect is) and the one port
// it named, never a wildcard host, a port range or a reserved port. It is judged afterwards as any pattern is, against the resolved
// address (T12): an address literal or `localhost` is decided here with no lookup at all; a name is asked about only when no held
// pattern could name it, and a name that then resolves somewhere its pattern does not authorise is refused by the connect as before.

import type { Manifest, Pattern } from '../../contracts/index.js'
import { LOCALHOST, LOOPBACK_LITERALS, couldAnyPatternMatch, isDeclarableConnectPattern, parsePattern, parsePortSpec, patternAuthorises } from './connect-patterns.js'
import { preflightConnect } from './connect-preflight.js'
import { isReservedPort } from './reserved-ports.js'
import { widensAuthority } from './update.js'

/**
 * The most addresses one integration may hold that its declaration did not name (provisional): a page that keeps asking is stopped here,
 * not by the person's patience. The count is of patterns `isAskedConnectPattern` and no declared pattern covers.
 */
export const MAX_ASKED_CONNECT_PATTERNS = 16

/** Whether a registered manifest lets its principal be asked at use: `net.tcp.askConnect` over a non-empty `connect`. */
export function mayAskConnect (manifest: Manifest): boolean {
  const tcp = manifest.capabilities.net?.tcp
  return tcp?.askConnect === true && tcp.connect !== undefined && tcp.connect.length > 0
}

/** One exact host and one exact port, a shape a manifest could declare: the only shape a question at use may carry. */
export function isAskedConnectPattern (pattern: Pattern): boolean {
  if (!isDeclarableConnectPattern(pattern, 'tcp.connect')) return false
  const parsed = parsePattern(pattern)
  if (parsed === null || parsed.host === '*') return false
  const port = parsePortSpec(parsed.port)
  return port !== null && port !== 'any' && port.lo === port.hi && !isReservedPort(port.lo)
}

/** The patterns of `held` that the declaration does not cover: what was added at use. */
export function addedConnectPatterns (declared: readonly Pattern[], held: readonly Pattern[]): readonly Pattern[] {
  return held.filter((pattern) => isAskedConnectPattern(pattern) && widensAuthority({ 'tcp.connect': declared }, { 'tcp.connect': [pattern] }))
}

/**
 * The pattern a connection to `hostArg:port` should be asked as, or null when no question may be put: a held pattern already authorises
 * it (the connect decides), the request is malformed or on a reserved port, or the pattern, once held, would authorise nothing (a
 * multicast or broadcast address, which no literal ever does). `held` is what the principal holds for `tcp.connect` now.
 */
export function askedConnectPattern (held: readonly Pattern[], hostArg: string, port: number): Pattern | null {
  if (isReservedPort(port)) return null
  const pre = preflightConnect(held, hostArg, port)
  if (!pre.ok) return null
  const { requested, eligible, isLiteral } = pre
  const candidate = `${requested.includes(':') ? `[${requested}]` : requested}:${String(port)}`
  if (!isAskedConnectPattern(candidate)) return null

  if (isLiteral || requested === LOCALHOST) {
    const addresses = requested === LOCALHOST ? LOOPBACK_LITERALS : [requested]
    if (eligible.some((pattern) => addresses.some((address) => patternAuthorises(pattern, requested, address, port)))) return null
    const own = parsePattern(candidate)
    return addresses.some((address) => patternAuthorises(own, requested, address, port)) ? candidate : null
  }
  return couldAnyPatternMatch(eligible, requested, port) ? null : candidate
}

/**
 * What a persisted `tcp.connect` grant restores to under `manifest`, for a principal that may be asked at use: each pattern the
 * declaration covers and each address added at use, never a pattern of any other shape (a wildcard the declaration no longer names).
 * Empty when nothing survives.
 */
export function restoredConnectPatterns (manifest: Manifest, persisted: readonly Pattern[]): readonly Pattern[] {
  if (!mayAskConnect(manifest)) return []
  const declared = manifest.capabilities.net?.tcp?.connect ?? []
  const kept = persisted.filter((pattern) => typeof pattern === 'string' && (!widensAuthority({ 'tcp.connect': declared }, { 'tcp.connect': [pattern] }) || isAskedConnectPattern(pattern)))
  return addedConnectPatterns(declared, kept).length > MAX_ASKED_CONNECT_PATTERNS ? [] : kept
}
