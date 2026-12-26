// String-level host validation, split out of ./connect.ts
// (docs/development/code-guidelines.md Rule 2). Imports nothing -- see
// ./README.md, this directory is pure by structural rule.
//
// Address-LITERAL canonicalisation belongs in ./address.ts's
// `canonicalAddress`, not here: a second, hand-rolled literal validator in
// this file could only drift from ./address-parse.ts's parsers over time
// (docs/open-questions.md A20). A call site that needs to check a literal
// compares `canonicalAddress(x) === x` instead.

export const MAX_PORT = 65535

/**
 * The lowest port a `tcp.listen` or `udp.bind` grant may ever reach
 * (capability-api.md A9 SS1: privileged ports are denied outright, at every
 * tier). Binding one opens a service, which is why this rule exists there and
 * deliberately does NOT apply to `connect` -- see ./connect-patterns.ts's
 * `portMatches`, where applying it would deny 80 and 443.
 *
 * `src/loader/manifest/capabilities.ts` still keeps a private copy under this
 * name, enforcing the same rule at manifest-parse time. That file is the
 * `loader` stream's, so deduplicating it is a one-line import swap left for a
 * loader PR rather than taken here (parallel-work.md: a change needing another
 * stream's file is a signal, not an edit). Same family as A26's three port
 * parsers.
 */
export const MIN_UNPRIVILEGED_PORT = 1024

/** RFC 1035's limit on a presentation-format domain name. */
export const MAX_HOST_LENGTH = 253

/**
 * Lower-cases ASCII letters only, strips URL brackets and one trailing root
 * dot, and trims.
 *
 * ASCII-only because that is precisely DNS's rule (RFC 4343) and because
 * `toLowerCase()` applies full Unicode case folding -- U+212A KELVIN SIGN
 * folds to `k`, among others. A comparison whose notion of equality is wider
 * than DNS's is a comparison that can be steered.
 *
 * The trailing dot is the DNS root label: `example.com.` and `example.com` are
 * the same name, and treating them as different names is one string away from
 * a bypass.
 */
export function normalizeHost (value: string): string {
  let text = value.trim().replace(/[A-Z]/g, (c) => c.toLowerCase())
  if (text.startsWith('[') && text.endsWith(']')) text = text.slice(1, -1)
  if (text.length > 1 && text.endsWith('.')) text = text.slice(0, -1)
  return text
}

/** The endings only a private network answers for (RFC 6762, 8375, and what home routers and intranets hand out). */
export const PRIVATE_SUFFIXES: readonly string[] = Object.freeze(['local', 'localhost', 'internal', 'home.arpa', 'lan', 'home', 'corp'])

/** True for a name, as `normalizeHost` writes it, that means something only inside a network: a single label, or one of `PRIVATE_SUFFIXES`. */
export function isPrivateNetworkName (name: string): boolean {
  return !name.includes('.') || PRIVATE_SUFFIXES.some((suffix) => name.endsWith(`.${suffix}`))
}

/**
 * True only for a host made of characters DNS and this file both understand.
 *
 * NON-ASCII IS REJECTED, LOUDLY AND DELIBERATELY. `normalizeHost` folds only
 * ASCII case, for the good reason above, so `api.exÄmple.com` and
 * `api.exämple.com` compare unequal -- and an app that derives its host the
 * normal way, `new URL(...).hostname`, gets the punycode A-label
 * `api.xn--exmple-cua.com`, which matches neither. Three spellings of one
 * name, none of them matching a manifest a human wrote in Unicode.
 *
 * That failed CLOSED, so it was never a hole; it was a trap. The author got a
 * denial with no explanation and no log line. Rejecting the pattern outright
 * is the same argument this file already makes for `*.example.com`: an app
 * author finds a deliberate reject in seconds, and a user never finds a
 * silent non-match at all.
 *
 * Making IDN genuinely work means normalising both sides to A-labels, which
 * needs UTS-46 -- a dependency or a hundred hand-written lines in a directory
 * that is meant to have neither. Recorded in docs/open-questions.md A19.
 */
export function isAsciiHost (value: string): boolean {
  return !/[^\x20-\x7e]/.test(value)
}

/** True only for a port an outbound connection can actually name. */
export function isValidPort (port: number): boolean {
  return Number.isInteger(port) && port >= 1 && port <= MAX_PORT
}
