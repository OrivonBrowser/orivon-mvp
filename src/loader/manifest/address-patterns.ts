// The address grammars of a manifest's `net` patterns -- a port range, and a
// host:port -- as ./capabilities.ts reads them. Same stance as ./manifest.ts:
// the input is adversarial, and every check rejects rather than repairs.

import { MAX_HOST_LENGTH, MAX_PORT } from '../../broker/policy/canonical-host.js'
import { declarableConnectHostRejection, parsePattern as parseConnectPattern, type ConnectPatternKind } from '../../broker/policy/connect-patterns.js'
import { describeValue, reject } from './manifest.js'

/** capability-api.md's open item A9, point 1: privileged ports denied outright, at every tier. */
const MIN_UNPRIVILEGED_PORT = 1024

const PORT_RANGE_PATTERN = /^([1-9][0-9]{0,4})(?:-([1-9][0-9]{0,4}))?$/

/**
 * Bare `lo-hi` or a single port, MAX_PORT-bounded, no leading zeros, no `"*"`.
 * `"*"` is handled by the caller with its own message -- it is a distinct
 * rejection reason (capability-api.md's open item A9, point 1), not a
 * parse failure.
 *
 * A THIRD implementation of this exact grammar, alongside the regex inside
 * connect-patterns.ts's exported `portMatches` and update.ts's PRIVATE
 * `parsePorts`/`parsePort`. Neither is reusable here without a signature
 * change this file cannot legally make (update.ts's version deliberately
 * accepts `"*"`, because it represents an ALREADY-GRANTED pattern set for a
 * coverage check -- the opposite of what a fresh manifest declaration must
 * accept -- and neither exposes the `{lo, hi}` shape this rejection message
 * needs). A known Rule-3 duplicate, not fixed here because doing so would
 * need a signature change to a file this one may not restructure alone.
 */
function parsePortRange (spec: string): { readonly lo: number, readonly hi: number } | null {
  const match = PORT_RANGE_PATTERN.exec(spec)
  if (match === null) return null
  const loText = match[1]
  if (loText === undefined) return null
  const lo = Number.parseInt(loText, 10)
  const hi = match[2] === undefined ? lo : Number.parseInt(match[2], 10)
  if (lo > MAX_PORT || hi > MAX_PORT || lo > hi) return null
  return { lo, hi }
}

/**
 * `tcp.listen.*` / `udp.bind.*`: capability-api.md's open item A9, point 1 --
 * declared range required, no privileged ports. Applied per scope by
 * `readBindScopes` below.
 */
export function validatePortRangePattern (pattern: string, field: string): void {
  if (pattern === '*') {
    reject(`${field}: "*" is rejected -- a declared port range is required (capability-api.md's open item A9, point 1)`)
  }
  const range = parsePortRange(pattern)
  if (range === null) reject(`${field} is not a valid port or port range: ${describeValue(pattern)}`)
  if (range.lo < MIN_UNPRIVILEGED_PORT) {
    reject(
      `${field}: privileged ports below ${MIN_UNPRIVILEGED_PORT} are denied at every tier ` +
      `(capability-api.md's open item A9, point 1) -- lowest requested port is ${range.lo}`
    )
  }
}

/**
 * `tcp.connect` / `https.connect` / `udp.send`: host:port. A wildcard host
 * pairs with any port or port range for the first two and only as `"*:*"`
 * for `udp.send` (capability-api.md).
 *
 * connect-patterns.ts's parsePattern only SPLITS the string -- it does not
 * check that the port half is a real port or range, because at connect time
 * an unreadable port spec just matches nothing (fail closed) rather than
 * needing to be rejected up front. A manifest-time check can and should be
 * pickier: reusing parsePortRange (above) here, rather than accepting
 * anything parsePattern's split tolerates, is a STRICTER subset of what the
 * runtime already treats as valid, so it cannot reject a pattern the runtime
 * would otherwise honour.
 */
export function validateConnectPattern (pattern: string, field: string, kind: ConnectPatternKind): void {
  // parseConnectPattern trims the WHOLE pattern before splitting, so leading
  // or trailing whitespace never survives into `parsed.host` -- but the
  // ORIGINAL string is what gets stored in the manifest and rendered in the
  // grant prompt (optionalStringArray pushes the raw item, never a trimmed
  // one). Checked on the raw pattern, not `parsed.host`, so this catches the
  // padding parseConnectPattern's own trim would otherwise hide from us.
  if (pattern !== pattern.trim()) {
    reject(`${field} has leading or trailing whitespace: ${describeValue(pattern)}`)
  }
  const parsed = parseConnectPattern(pattern)
  if (parsed === null) {
    reject(`${field} is not a valid host:port pattern: ${describeValue(pattern)}`)
  }
  if (parsed.port !== '*' && parsePortRange(parsed.port) === null) {
    reject(`${field} has a malformed port: ${describeValue(pattern)}`)
  }
  validateConnectHost(parsed.host, pattern, field, kind)
}

/**
 * The host half of a connect/send pattern -- previously unchecked entirely
 * (finding 2). The DECISION (which hosts a manifest may declare, and why --
 * every reason here is one `hostMatches` would deny on EVERY call, so
 * rejecting it up front can never refuse a pattern the runtime would
 * otherwise have honoured) now lives in `declarableConnectHostRejection`
 * (`../../broker/policy/connect-patterns.js`): `../broker/policy/request-
 * grant.ts` needs the exact same grammar for its own `requestGrant()` check
 * (R2-01), and `src/broker/` may never import `src/loader/`
 * (`../broker/README.md`) -- the same precedent `policy/manifest-
 * patterns.ts` already set for `patternSetFromCapabilities`. What stays
 * here is only the developer-facing MESSAGE per rejection reason -- one
 * implementation of the grammar, one of the wording (code-guidelines.md
 * Rule 3), never two of either.
 */
function validateConnectHost (host: string, pattern: string, field: string, kind: ConnectPatternKind): void {
  const rejection = declarableConnectHostRejection(host, pattern, kind)
  if (rejection === null) return
  switch (rejection) {
    case 'wildcard-needs-wildcard-port':
      reject(
        `${field}: udp.send accepts the "*" wildcard host only paired with a "*" port, as "*:*" ` +
        `(a wildcard with a bounded port is accepted for tcp.connect and https.connect only) -- got ${describeValue(pattern)}`
      )
      break
    case 'bracketed-wildcard':
      reject(`${field}: write the wildcard host as "*", never bracketed -- got ${describeValue(pattern)}`)
      break
    case 'sub-glob':
      reject(
        `${field}: sub-glob hosts are not supported -- ${describeValue(host)} would match nothing ` +
        `at connect time (connect-patterns.ts has no sub-glob support); write the literal host instead`
      )
      break
    case 'non-ascii':
      reject(`${field} has a non-ASCII host: ${describeValue(host)}`)
      break
    case 'too-long':
      reject(`${field} host exceeds ${MAX_HOST_LENGTH} characters: ${describeValue(host)}`)
      break
    case 'not-canonical':
      reject(`${field} host is not written canonically (whitespace or case) -- write it exactly as it will be compared: ${describeValue(host)}`)
      break
    case 'empty-label':
      reject(`${field} host has an empty label: ${describeValue(host)}`)
      break
    case 'address-not-canonical':
      reject(`${field} host is address-shaped but not written canonically, so it matches nothing at connect time: ${describeValue(host)}`)
      break
  }
}
