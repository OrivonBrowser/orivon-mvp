// How a log line names the principal of a host. A principal of an integration holds the origin of the site that offered it (`integration:<origin>#<id>`), and in a private session the
// origin is a site the person visited, which no line of that session's log may carry: there a host is its kind and a short hash that holds for this run, so two lines about one host
// still say they are about one, and nothing says whose it is. Elsewhere the principal is the line's own, as the row the person sees is found by it. No Electron.
import { createHash, randomBytes } from 'node:crypto'
import { parsePrincipal } from '../../broker/policy/principal.js'
import type { Principal } from '../../broker/policy/principal.js'

/** Mixed into every hash, made once for the process: the same principal reads the same until the browser quits, and never the same in another run. */
const RUN = randomBytes(8)

/** Hex digits of the hash a private session's lines carry. */
const HASH_DIGITS = 8

/** What a line writes for `principal`: the principal itself, or, in a private session, its kind and the hash of this run. */
export function hostLabel (principal: Principal, privateSession: boolean): string {
  if (!privateSession) return principal
  const kind = parsePrincipal(principal)?.kind ?? 'principal'
  return `${kind} ${createHash('sha256').update(RUN).update(principal).digest('hex').slice(0, HASH_DIGITS)}`
}
