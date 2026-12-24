// The key every one of the broker's own tables is kept under.

import { fail } from './errors.js'
import { parsePrincipal, principalKey } from './policy/principal.js'

/**
 * The key a grant, a handle table and the data kept for a holder are filed under, through the one definition of it
 * (./policy/principal.ts's `principalKey`). `HandleTable`'s private `#key()` does the same for its own table, and the two
 * have to agree: `https://app.example:443` and `https://app.example` must land on one grant record, not two with half the
 * capabilities each. A site's key and an integration principal's (`integration:<origin>#<declarationId>`) are the two
 * keys: an extension id and an `internal:` caller never are.
 *
 * Reported as 'internal', as ./errors.ts says of a broker fault: every caller is expected to have derived a real origin
 * through `callerKeyFromSenderFrame` (T3), which refuses a frame that spells a principal, or to be main handing over a
 * principal it built. Never a denial an app sees.
 */
export function canonical (origin: string): string {
  const key = principalKey(origin)
  if (key === null) throw fail('internal', 'broker method called with a string that is not an origin or an integration principal')
  return key
}

/** The key `use`'s site doors take. An integration's code grants are written through the doors main alone opens (./capabilities/use.ts), so a principal is refused here. */
export function siteCanonical (origin: string): string {
  if (parsePrincipal(origin)?.kind === 'integration') throw fail('internal', 'broker method called with a string that is not an origin')
  return canonical(origin)
}
