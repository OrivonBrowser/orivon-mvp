// T22's CSP source derivation (security-model.md, ADR-0006), pure and
// side-effect-free -- computes the grant-derived SOURCE LISTS only;
// src/loader/serve/csp.ts assembles them into the header the served
// response carries. See README.md's Design notes for this file's two scope
// gaps (A42, A43).
//
// THE SECURITY INVARIANT: every emitted source names a (host, port) pair a
// SINGLE granted pattern names LITERALLY -- no port wildcard standing in
// for a range, no `*` standing in for public-unicast, no subdomain
// wildcard, no scheme the capability does not itself mean. Being WIDER
// than the grant costs the user the grant they refused; that is the only
// one of the two directions that is a security bug. Being narrower is not
// free either -- see `omitted` on `ConnectSrcPolicy`, below. The one
// deliberate exception is `reachSourcesFor`'s `https:` for a `*` host.
//
// DERIVES FROM THE GRANTED PATTERNS, NEVER THE MANIFEST'S DECLARED ONES
// (../index.ts's own connect() precedent, A18): using the manifest here
// would let CSP permit reach the user explicitly refused.

import type { Pattern } from '../../contracts/index.js'
import { MAX_HOST_LENGTH, normalizeHost } from './canonical-host.js'
import { type HostSpecKind, hostSpecKind, parsePattern, parsePortSpec } from './connect-patterns.js'
import { MAX_PATTERNS } from './connect.js'

export type ConnectSrcOmissionReason =
  /** `granted` was not an array -- a corrupted grant store, never an app author's mistake. Names the whole grant, not one pattern. */
  | 'bad-grant'
  /** More than `MAX_PATTERNS` granted. Whole grant -- mirrors checkConnect's own too-many-patterns denial. */
  | 'too-many-patterns'
  /** Not a `host:port` pattern: unsplittable, empty, over-length, non-ASCII, or unbracketed IPv6. */
  | 'bad-pattern'
  /** The host authorises nothing anyway -- a sub-glob, or a non-canonical address literal. */
  | 'host-authorises-nothing'
  /** `*`. CSP's bare `*` would also permit loopback and the LAN, which a `*` grant explicitly does not. */
  | 'host-any-public-unicast'
  /** An IPv6 literal. CSP's host grammar has no `[`, `]` or `:` in it -- confirmed in Electron 44.0.0/Chrome 152 (2026-09-02) that Chromium drops such a source outright rather than partially honouring it. */
  | 'host-ipv6-literal'
  /** The host is over `MAX_HOST_LENGTH`, or otherwise fails the output allowlist. */
  | 'bad-host'
  /** The port part is not `*`, a single port, or an inclusive `lo-hi` range. */
  | 'bad-port'
  /** A port range wider than `MAX_ENUMERATED_PORTS`. Same rule as `*`: unenumerable is unrepresentable. */
  | 'port-range-too-wide'
  /** `MAX_CONNECT_SRC_SOURCES` reached. This pattern, and every pattern after it in grant order. */
  | 'over-budget'

export interface OmittedPattern {
  /** Absent only for a whole-grant reason (`bad-grant`, `too-many-patterns`) that names no single pattern. */
  readonly pattern?: Pattern
  readonly reason: ConnectSrcOmissionReason
}

export interface ConnectSrcPolicy {
  /** `connectSrcFor`: always begins with `'self'`. `reachSourcesFor`: never contains it. */
  readonly sources: readonly string[]
  /**
   * Every granted pattern with no safe CSP representation, and why --
   * reported rather than silently dropped, the same reason `checkConnect`
   * returns a closed `ConnectDenialReason` union instead of a bare boolean.
   * The grant prompt / trust indicator (later build steps) need to be able
   * to say "`fetch` to this host is not covered by CSP even though
   * `orivon.net.connect` is" -- and, for a P2P app such as a torrent client,
   * "CSP cannot cover this grant at all". Non-empty `omitted` means the
   * emitted `sources` are STRICTER than the grant; nothing further reports
   * how much.
   */
  readonly omitted: readonly OmittedPattern[]
}

// AI-RECOMMENDED, NOT AN OWNER DECISION. Sized against: a torrent client's
// realistic range is 6881-6889 (nine ports); MAX_PATTERNS is 256, so an
// unbounded enumeration is 256 x 65535 tokens. Neither number is specified
// anywhere in the corpus.
const MAX_ENUMERATED_PORTS = 16
// Counts `'self'` -- the real ceiling on GRANTED sources is 127, not 128.
const MAX_CONNECT_SRC_SOURCES = 128

const HOSTNAME_RE = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*$/
const IPV4_RE = /^(?:[0-9]{1,3}\.){3}[0-9]{1,3}$/

/**
 * The host half of an emitted source, or `null` if it fails the allowlist.
 *
 * MANDATORY, NOT DEFENCE IN DEPTH: `isAsciiHost` (./canonical-host.ts)
 * permits any printable ASCII, including space and `;`, and either one
 * emitted verbatim either reads as TWO CSP sources (a space splits a source
 * list) or terminates the directive early and injects a second one (a `;`
 * closes it). These regexes are the only thing standing between a
 * user-granted host and a CSP-injection bug. Also bounds every host to
 * `MAX_HOST_LENGTH`, not connect-patterns.ts's wider `MAX_PATTERN_LENGTH`
 * (300, sized for a host plus a port range) -- without that, a 254-298
 * character host would pass here while checkConnect denies the identical
 * host with `bad-host`, the one place this file would have been WIDER than
 * the broker's own check.
 *
 * `kind` is already narrowed to the two shapes that ever reach here --
 * `'any-public-unicast'` and `'authorises-nothing'` are filtered out by the
 * caller, and an address literal containing a colon is filtered out too
 * (`host-ipv6-literal`), so an address literal reaching this function is
 * always IPv4.
 */
function hostToken (normalizedHost: string, kind: Exclude<HostSpecKind, 'any-public-unicast' | 'authorises-nothing'>): string | null {
  if (normalizedHost.length > MAX_HOST_LENGTH) return null
  if (kind === 'address-literal') return IPV4_RE.test(normalizedHost) ? normalizedHost : null
  return HOSTNAME_RE.test(normalizedHost) ? normalizedHost : null
}

/**
 * The `:port` tokens a spec expands to, or the reason it cannot -- the
 * reason itself, not a sentinel, so the caller cannot map it to the wrong
 * `ConnectSrcOmissionReason`. Always at least one token on success:
 * `parsePortSpec` guarantees `lo <= hi`.
 */
function portTokens (portSpec: string): readonly string[] | 'bad-port' | 'port-range-too-wide' {
  const parsed = parsePortSpec(portSpec)
  if (parsed === null) return 'bad-port'
  if (parsed === 'any') return ['*']

  const count = parsed.hi - parsed.lo + 1
  if (count > MAX_ENUMERATED_PORTS) return 'port-range-too-wide'

  const tokens: string[] = []
  for (let port = parsed.lo; port <= parsed.hi; port++) tokens.push(String(port))
  return tokens
}

type Translated =
  | { readonly pattern: Pattern, readonly tokens: readonly string[] }
  | { readonly pattern: Pattern, readonly reason: ConnectSrcOmissionReason }

/**
 * One pattern to its `host:port` source tokens, or the reason it has none.
 * No budget logic here -- every pattern is translated in full, even past
 * where the budget will later cut off, so a malformed pattern past the cap
 * still reports `bad-port`/`bad-host` rather than a misleading
 * `over-budget` that hides the real mistake from its author.
 */
function translate (pattern: Pattern): Translated {
  const parsed = parsePattern(pattern)
  if (parsed === null) return { pattern, reason: 'bad-pattern' }

  const kind = hostSpecKind(parsed.host)
  if (kind === 'authorises-nothing') return { pattern, reason: 'host-authorises-nothing' }
  if (kind === 'any-public-unicast') return { pattern, reason: 'host-any-public-unicast' }

  const normalized = normalizeHost(parsed.host)
  // Gated on `kind`, not a bare `.includes(':')`: a bracketed spec that is
  // NOT valid IPv6 (`[a:b:c]:443`, say) classifies as 'hostname', not
  // 'address-literal' -- it must fall through to hostToken's HOSTNAME_RE
  // and report `bad-host`, not be mislabelled as an IPv6 literal it isn't.
  if (kind === 'address-literal' && normalized.includes(':')) {
    return { pattern, reason: 'host-ipv6-literal' }
  }

  const host = hostToken(normalized, kind)
  if (host === null) return { pattern, reason: 'bad-host' }

  const ports = portTokens(parsed.port)
  if (typeof ports === 'string') return { pattern, reason: ports }

  return { pattern, tokens: ports.map((port) => `${host}:${port}`) }
}

/** The host half of an already-assembled `host:port` token. */
function hostOf (token: string): string {
  return token.slice(0, token.lastIndexOf(':'))
}

/**
 * Walks the grant in order, admitting each pattern's tokens all-or-nothing
 * once budget allows. A token already emitted by an EARLIER pattern -- or
 * already covered by an earlier pattern's `host:*` -- costs nothing, so a
 * pattern can be fully represented even when none of its own tokens are
 * new. That is the only direction dropping a token is sound in: dropping
 * one in favour of a LATER pattern's token would let that later pattern's
 * own rejection (budget, or anything else) silently erase an earlier
 * grant's authority -- exactly the trap a REDUCE-before-BUDGET phase falls
 * into, which is why there is no such phase.
 *
 * Once one pattern does not fit, every pattern after it in grant order is
 * `over-budget` too -- even a pattern that would itself cost nothing. That
 * is a deliberate, documented over-report: the alternative -- still
 * checking cost for patterns past the cutoff, and admitting the zero-cost
 * ones -- makes the emitted set depend on which patterns happen to be free
 * rather than on grant order, breaking the prefix property this function's
 * callers (and the "appending a pattern cannot evict an earlier one" test)
 * rely on.
 */
function emit (translated: readonly Translated[]): ConnectSrcPolicy {
  const sources: string[] = ["'self'"]
  const emittedTokens = new Set<string>(sources)
  const wildcardHosts = new Set<string>()
  const omitted: OmittedPattern[] = []
  let full = false

  for (const t of translated) {
    if ('reason' in t) {
      omitted.push({ pattern: t.pattern, reason: t.reason })
      continue
    }
    if (full) {
      omitted.push({ pattern: t.pattern, reason: 'over-budget' })
      continue
    }

    const newTokens = t.tokens.filter((token) => {
      if (emittedTokens.has(token)) return false
      return !wildcardHosts.has(hostOf(token))
    })

    if (sources.length + newTokens.length > MAX_CONNECT_SRC_SOURCES) {
      omitted.push({ pattern: t.pattern, reason: 'over-budget' })
      full = true
      continue
    }

    for (const token of newTokens) {
      emittedTokens.add(token)
      sources.push(token)
      if (token.endsWith(':*')) wildcardHosts.add(hostOf(token))
    }
  }

  return { sources, omitted }
}

/**
 * The CSP `connect-src` value for one origin's granted `tcp.connect`
 * patterns. `'self'` is always first and always present, even with an
 * empty grant -- an app must be able to fetch its own cached bundle
 * (ADR-0007: the bundle is served AT the app's own origin, inside its own
 * partition).
 */
export function connectSrcFor (granted: readonly Pattern[]): ConnectSrcPolicy {
  if (!Array.isArray(granted)) {
    return { sources: ["'self'"], omitted: [{ reason: 'bad-grant' }] }
  }
  // Mirrors checkConnect's own too-many-patterns denial (connect.ts). One
  // omitted entry for the whole grant, not one per pattern -- a grant this
  // size is already meaningless, and enumerating it here would be the same
  // unbounded-work bug MAX_PATTERNS exists to prevent, one function over.
  if (granted.length > MAX_PATTERNS) {
    return { sources: ["'self'"], omitted: [{ reason: 'too-many-patterns' }] }
  }

  return emit(granted.map(translate))
}

/** Whether a source `connectSrcFor` emits for `granted` names `host` and `port`: what a gate that stands beside the policy may let through. */
export function connectSrcAdmits (granted: readonly Pattern[], host: string, port: number | string): boolean {
  return connectSrcFor(granted).sources.some((source) => source === `${host}:${port}` || source === `${host}:*`)
}

/** Omission reasons the `https:` scheme source covers: each names reach the grant really holds. */
const COVERED_BY_HTTPS_SCHEME: ReadonlySet<ConnectSrcOmissionReason> = new Set<ConnectSrcOmissionReason>([
  'host-any-public-unicast', 'host-ipv6-literal', 'port-range-too-wide', 'over-budget'
])

/** A `*` host whose port spec parses -- one that genuinely authorises something. */
function isAnyHostThatAuthorises (entry: OmittedPattern): boolean {
  if (entry.reason !== 'host-any-public-unicast' || entry.pattern === undefined) return false
  const parsed = parsePattern(entry.pattern)
  return parsed !== null && parsePortSpec(parsed.port) !== null
}

/**
 * The sources one origin's granted `https.connect` patterns contribute to
 * the reach directives (`connect-src`, `img-src`, `font-src`, `media-src`):
 * the requests `src/loader/serve/serve.ts`'s `fetchThirdParty` authorises against
 * that same grant. No `'self'` -- the caller assembles each directive.
 *
 * SCHEME-QUALIFIED, `https://host:port`, never a bare `host:port`, and
 * never `ws:`/`wss:`: a WebSocket never reaches the handler that re-checks
 * the grant.
 *
 * A `*` host emits the `https:` scheme source instead, the one source here
 * wider than the grant: every `https:` request it admits reaches the app's
 * own `protocol.handle` and is re-authorised live there, which still
 * refuses loopback and private addresses. `WebTransport` is the exception: the
 * same source admits it and its sessions never reach that handler
 * (docs/architecture/security-model.md, T22). See src/loader/README.md's
 * Design notes for what it admits beyond that handler.
 */
export function reachSourcesFor (granted: readonly Pattern[]): ConnectSrcPolicy {
  const { sources, omitted } = connectSrcFor(granted)
  if (omitted.some(isAnyHostThatAuthorises)) {
    return { sources: ['https:'], omitted: omitted.filter((entry) => !COVERED_BY_HTTPS_SCHEME.has(entry.reason)) }
  }
  return { sources: sources.slice(1).map((token) => `https://${token}`), omitted }
}
