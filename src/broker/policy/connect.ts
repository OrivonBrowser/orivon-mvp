// Capability checking at the call site -- testing.md's six security-critical
// areas (the first), and security-model.md T12.
//
// THE ONE IDEA, stated before anything else, because a perfectly correct
// pattern matcher placed in the wrong order is worth nothing:
//
//   Patterns are matched against WHAT THE HOST RESOLVES TO, never against the
//   hostname the app supplied.
//
// An app declares `evil.example:443`, the user grants it, the app calls
// connect('evil.example'), and a TTL-0 nameserver answers 127.0.0.1. A
// checker comparing strings says yes, and the app is now talking to the
// user's own machine. The matcher was never wrong -- it was asked the wrong
// question.
//
// So the order below is fixed and load-bearing: RESOLVE ONCE, check EVERY
// address that came back, and hand the caller the validated literals to
// dial -- see ConnectAllowed.addresses's own comment for why the allow
// branch carries data instead of a bare boolean.
//
// Takes the GRANTED patterns only, never the manifest's declared ones (see
// checkConnect's own comment, A18). SCOPE (tcp.connect vs tcp.listen/
// udp.bind): see ./connect-patterns.ts's header. Split into three files
// (Rule 2): ./canonical-host.ts, ./connect-patterns.ts, this file. Pure by
// construction like the rest of this directory (./README.md).

import type { OrivonErrorCode, Pattern } from '../../contracts/index.js'
import { canonicalAddress, classifyAddress, isFakeIpAnswer } from './address.js'
import { MAX_HOST_LENGTH, isAsciiHost, isValidPort, normalizeHost } from './canonical-host.js'
import { LOCALHOST, LOOPBACK_LITERALS, couldAnyPatternMatch, patternAuthorises } from './connect-patterns.js'
import type { ParsedPattern } from './connect-patterns.js'
import type { NearAddress } from './local-addresses.js'
import { preflightConnect } from './connect-preflight.js'

/**
 * Resolves a hostname to every address it currently answers with.
 *
 * ASYNC because every real implementation is, and a synchronous signature
 * would push resolution back out to the caller -- which is exactly the split
 * that lets a broker check one set of addresses and connect to another.
 *
 * A resolution FAILURE is not a denial and must not be reported as one: it is
 * 'unreachable' with a platformCode, an attempt the app was permitted to make
 * (../../contracts/errors.ts). So a rejection propagates out of checkConnect
 * for the broker to map, rather than being flattened into 'denied' here. Both
 * outcomes fail closed; only one of them tells honest Node code why its retry
 * loop should give up.
 *
 * THE PRICE OF THAT, AND WHY THE GATE BELOW EXISTS. Two outcomes an app can
 * tell apart is an oracle: "name exists" and "name does not exist" are
 * distinguishable whatever this function returns. `couldAnyPatternMatch`
 * denies BEFORE resolving whenever no granted pattern could authorise the
 * request however it resolved, so the oracle is reachable only for requests
 * the grant genuinely could have allowed.
 */
export type Resolver = (host: string, asker?: string) => Promise<readonly string[]>

export interface ConnectAllowed {
  readonly allowed: true
  /**
   * The addresses to dial, canonical and already validated.
   *
   * DIAL THESE, never `hostArg`. This is the second half of the T12
   * mitigation and the reason the allow branch -- not the denial branch --
   * is the one carrying data: a broker physically cannot proceed without
   * destructuring this, so "resolve, check, then connect to the literal"
   * is enforced by the shape of the return value rather than by a comment
   * somebody has to remember to read.
   *
   * Every element equals its own `canonicalAddress(...)`, so `net.isIP`
   * accepts it and no dialer will re-resolve it. Deduplicated, and never
   * longer than MAX_ANSWERS.
   */
  readonly addresses: readonly string[]
}

/**
 * Why a connection was refused. FOR THE BROKER'S LOCAL LOG ONLY. It must
 * never reach the renderer.
 *
 * ../../contracts/errors.ts on 'denied': "If denials varied by reason, an app
 * could iterate through them and map exactly which pattern, port or address
 * class is blocked, turning the permission boundary itself into a probe
 * target." That is still true, and it is a statement about what crosses IPC,
 * which is where the broker flattens every one of these to a bare
 * `{ code: 'denied' }`.
 *
 * It is NOT an argument for the decision function being unable to say what
 * happened: `reason` and `checked` (on ConnectDenied, below) exist precisely
 * so the broker's local log can say something specific without resolving a
 * SECOND time to get it -- the one thing the header forbids. Same answer
 * ./paths.ts gives to the identical question.
 *
 * Closed union rather than a free-form string so the broker's logging switch
 * is exhaustive and a new reason cannot be added without every call site being
 * told about it. Same reasoning as OrivonErrorCode, one layer down.
 */
export type ConnectDenialReason =
  /** No granted patterns, or an empty list. Absence means absence. */
  | 'not-declared'
  /** More patterns than MAX_PATTERNS. Fail closed rather than scan them. */
  | 'too-many-patterns'
  /** `port` was not an integer in 1..65535. */
  | 'bad-port'
  /** `hostArg` was not a string, was empty, was over-long, or was not ASCII. */
  | 'bad-host'
  /** `hostArg` was an IPv4 address in a non-canonical encoding, or an address carrying a zone id. */
  | 'non-canonical-host'
  /** No granted pattern could authorise this host and port however it resolved. */
  | 'no-pattern-possible'
  /** The resolver returned nothing. `[].every(ok)` is true; this is not. */
  | 'empty-resolution'
  /** More answers than MAX_ANSWERS. */
  | 'too-many-answers'
  /** An answer was not a string, or not a canonical address literal. */
  | 'bad-answer'
  /** Answers were fine; no pattern matched one of them at this port. */
  | 'no-pattern-match'
  /** The port is one no blanket grant reaches, and no pattern named it exactly (A82). */
  | 'reserved-port'
  /** A name answered an address of the fake-IP range that one of this computer's own interfaces holds, which no allowance of that range covers. */
  | 'own-address'

export interface ConnectDenied {
  readonly allowed: false
  /**
   * Always 'denied', never anything else.
   *
   * Typed through OrivonErrorCode so that renaming the code in
   * ../../contracts/errors.ts breaks this build instead of silently leaving
   * the broker emitting a string no app switches on.
   */
  readonly code: Extract<OrivonErrorCode, 'denied'>
  /** LOCAL LOG ONLY. Never send this, or anything derived from it, to an app. */
  readonly reason: ConnectDenialReason
  /**
   * The addresses that were actually checked, when the denial happened late
   * enough for there to be any. LOCAL LOG ONLY, same rule as `reason`.
   *
   * Present so the broker can write "app X was denied 10.0.0.5:22" without
   * resolving the name a second time -- which is the thing the header
   * forbids, and which the previous design silently required.
   */
  readonly checked?: readonly string[]
}

export type ConnectDecision = ConnectAllowed | ConnectDenied

function deny (reason: ConnectDenialReason, checked?: readonly string[]): ConnectDenied {
  return checked === undefined
    ? { allowed: false, code: 'denied', reason }
    : { allowed: false, code: 'denied', reason, checked }
}

/**
 * Bounds on the two lists whose length is chosen by somebody else.
 *
 * Item LENGTHS were already bounded; item COUNTS were not, and the work is
 * their product. Measured before this bound existed: 20000 patterns against
 * 1000 answers took 13.9 SECONDS of synchronous CPU in one checkConnect call,
 * on the broker's UI thread -- security-model.md T11b by name, and LIMITS'
 * in-flight cap bounds the number of operations rather than the cost of one.
 * Pattern count is grant-controlled (bounded by what the manifest declared
 * and the user then granted); answer count is DNS-controlled.
 *
 * Both are far above anything real: a torrent client declares one pattern,
 * and a round-robin CDN answers with a handful of addresses. Exceeding
 * either denies, which is the same direction everything else here fails.
 */
// Exported so a second consumer (../policy/connect-src.ts's CSP `connect-src`
// derivation) enforces the same bound instead of a second copy of 256 that
// can drift from this one.
/** Re-exported from ./connect-preflight.ts, where the bound is applied, so every importer keeps one name for it (Rule 3). */
export { MAX_PATTERNS } from './connect-preflight.js'
// Exported so a second consumer (../../loader/fetch/install-origin.ts's T12 guard,
// which resolves once against the same kind of untrusted answer count) shares
// this bound instead of a second copy that can drift from it (Rule 3).
export const MAX_ANSWERS = 64

/** What a replacement grant makes of a connection that is already open: `covered`; `own-address`, not covered only because this computer now holds the fake-IP answer the dial was let through for; or `uncovered`. */
export type RegrantDecision = 'covered' | 'own-address' | 'uncovered'

/**
 * Whether `patterns` still authorise a connection that is already open to
 * `address`:`port`, asked for as `hostArg`: checkConnect's own decision,
 * re-run against a replacement grant (HandleTable.replaceGrant) with the
 * address the socket actually reached, so nothing is resolved again.
 * `fakeIpAnswers`, `ownAddress` and `near` mean what they mean for a dial:
 * the allowance holds only for a caller that can say which addresses are this computer's, and
 * not for one of them, read again now. `own-address` says that was the only thing that
 * left the connection uncovered, so the caller can say so as the dial's refusal does.
 */
export function regrantDecision (patterns: readonly Pattern[], hostArg: string, address: string, port: number, { fakeIpAnswers = false, ownAddress, near }: ConnectCheckOptions = {}): RegrantDecision {
  const pre = preflightConnect(patterns, hostArg, port)
  if (!pre.ok) return 'uncovered'
  const reached = canonicalAddress(address)
  if (reached === null) return 'uncovered'
  const earned = fakeIpAnswers && ownAddress !== undefined && !pre.isLiteral
  const held = earned && isFakeIpAnswer(reached) && ownAddress(reached)
  const covers = (allowance: boolean): boolean => pre.eligible.some((pattern) => patternAuthorises(pattern, pre.requested, reached, port, near, allowance))
  if (covers(earned && !held)) return 'covered'
  return held && covers(true) ? 'own-address' : 'uncovered'
}

/** Whether `patterns` still authorise a connection already open (`regrantDecision`). */
export const connectStillAuthorised = (patterns: readonly Pattern[], hostArg: string, address: string, port: number, options: ConnectCheckOptions = {}): boolean => regrantDecision(patterns, hostArg, address, port, options) === 'covered'

/** What a caller of `checkConnect` may ask for beyond the grant. */
export interface ConnectCheckOptions {
  /**
   * Accept, as the answer of a NAME, an address of 198.18.0.0/15 (`isFakeIpAnswer`) wherever the rule would accept a public one: a proxy on this computer in fake-IP mode answers every
   * name with such an address and routes by the name. Only a check whose dial is bound to the name by its handshake sets it (a host instance's `connectSecure`); a literal address, a
   * pattern that names an address, every other reserved or private range and `tcp.connect`, which sets nothing, keep their rules.
   */
  readonly fakeIpAnswers?: boolean
  /**
   * Whether `address` is held by one of this computer's own interfaces, read at each check. A proxy's tunnel interface usually holds an address of the fake-IP range itself, and a name that
   * answers it would reach every listener of this computer bound to all its interfaces, so the allowance does not cover such an answer (`own-address`). Without it, `fakeIpAnswers`
   * allows nothing: the caller that knows this computer's addresses is the one that may accept a fake-IP answer.
   */
  readonly ownAddress?: (address: string) => boolean
  /**
   * A second grant that speaks for a resolved address the patterns do not (./lan-send.ts). It is asked about answers only: whether a name may be resolved at all is still decided by the
   * patterns alone.
   */
  readonly alsoAuthorises?: (address: string) => boolean
  /** Which public addresses are this computer's or its network's (./local-addresses.ts): only a pattern that writes one out reaches it. */
  readonly near?: NearAddress
}

/**
 * Decides whether `patterns` -- the GRANTED pattern list, never the
 * manifest's DECLARED one (the two differ whenever the user granted less
 * than an app asked for; A18) -- authorises an outbound TCP connection to
 * `hostArg`:`port`, resolving through the injected `resolveFn`. The caller
 * owns reading the manifest and running the grant-subset check
 * (capability-api.md A9's second section); this function only sees the
 * result and has nothing to say about whether a declaration is well-formed.
 *
 * Resolves once, requires EVERY returned address to pass, and returns the
 * validated canonical literals for the caller to dial. One bad answer denies
 * the whole connection -- a host that answers 93.184.216.34 and 127.0.0.1 is a
 * host mounting the attack, and Node 24's `autoSelectFamily: true` means the
 * caller may well pick the second one.
 *
 * Never throws on its own account. A rejection from `resolveFn` propagates:
 * see the note on Resolver.
 *
 * `parsedPatterns`, when supplied, MUST be `patterns.map(parsePattern)` for
 * this exact `patterns` array -- a caller checking the same grant repeatedly
 * (GrantLedger.parsedPatternsFor, for authorisedSend's per-datagram udp.send
 * check in ../index.ts) may pass its cached result instead of paying to
 * redo it on every call. A length mismatch means the two arguments do not
 * actually correspond, so this parses fresh rather than trusting a caller's
 * mistake -- every OTHER validation and the live resolve below are unchanged
 * either way.
 */
export async function checkConnect (
  patterns: readonly Pattern[],
  hostArg: string,
  port: number,
  resolveFn: Resolver,
  parsedPatterns?: ReadonlyArray<ParsedPattern | null>,
  options: ConnectCheckOptions = {}
): Promise<ConnectDecision> {
  // Runtime shape guard, kept for the same reason hostArg and answer each get
  // one below: the type signature is a compile-time promise, not a runtime
  // one. `patterns` is GrantLedger's rehydration of a persisted grant store
  // -- untrusted JSON shape -- and this function's own doc comment promises
  // it never throws on its own account, so anything other than a real array
  // (a bare string, null, undefined, a whole Manifest) denies instead of
  // throwing out of `.length` or `.map`.
  // Every check this shares with checkConnectSecure lives in one place now --
  // see ./connect-preflight.ts for why that matters, what stays split, and the
  // ordering contract (request validation before anything grant-dependent).
  const pre = preflightConnect(patterns, hostArg, port, parsedPatterns)
  if (!pre.ok) return deny(pre.reason)
  const { requested, eligible, isLiteral } = pre

  if (!couldAnyPatternMatch(eligible, requested, port)) return deny('no-pattern-possible')

  // `localhost` is answered, never resolved, and its answer is a constant no
  // attacker chose -- so, unlike a DNS answer, dialling only the part of it
  // the grant covers reopens no rebinding window.
  if (requested === LOCALHOST) {
    const covered = LOOPBACK_LITERALS.filter((address) => eligible.some((pattern) => patternAuthorises(pattern, requested, address, port)))
    return covered.length === 0
      ? deny('no-pattern-match', LOOPBACK_LITERALS)
      : Object.freeze({ allowed: true, addresses: Object.freeze(covered) })
  }

  const answers = isLiteral ? [requested] : await resolveFn(requested)
  const ownAddress = options.ownAddress
  const fakeIp = options.fakeIpAnswers === true && ownAddress !== undefined && !isLiteral

  // Fail closed on an empty answer. `[].every(...)` is TRUE, and a check built
  // on it would wave through exactly the host whose nameserver returned
  // nothing.
  if (answers.length === 0) return deny('empty-resolution')
  if (answers.length > MAX_ANSWERS) return deny('too-many-answers')

  const addresses: string[] = []
  for (const answer of answers) {
    if (typeof answer !== 'string') return deny('bad-answer', addresses)

    const address = normalizeHost(answer)

    // Every answer must be a CANONICAL address literal, spelled exactly the
    // way canonicalAddress would spell it -- not merely something it can
    // parse. The caller dials what this function returns, so anything a
    // dialer would resolve again is the rebinding window reopened one layer
    // down, and a real resolver always answers in canonical form: this
    // asserts the guarantee is enforced here rather than only inherited from
    // that assumption. See address.ts's canonicalAddress.
    if (canonicalAddress(address) !== address) return deny('bad-answer', [...addresses, address])

    // An answer of the fake-IP range that this computer holds is no proxy's stand-in for the name: the allowance does not reach it, and only a pattern that names the address does.
    const held = fakeIp && isFakeIpAnswer(address) && ownAddress?.(address) === true
    const authorised = (allowance: boolean): boolean => eligible.some((pattern) => patternAuthorises(pattern, requested, address, port, options.near, allowance))
    if (!authorised(fakeIp && !held) && options.alsoAuthorises?.(address) !== true) {
      return deny(held && authorised(true) ? 'own-address' : 'no-pattern-match', [...addresses, address])
    }

    // Deduplicated: a resolver may repeat an address, and the caller opens one
    // socket per element against a documented cap (LIMITS.concurrentSockets).
    if (!addresses.includes(address)) addresses.push(address)
  }

  // Frozen because the gap between deciding and dialling is the only place a
  // validated set can be edited, and nothing downstream re-checks it.
  return Object.freeze({ allowed: true, addresses: Object.freeze(addresses) })
}
