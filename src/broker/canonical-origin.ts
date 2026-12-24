// The key every one of the broker's own tables is kept under.

import { fail } from './errors.js'
import { isolationKeyFromUrl } from './policy/origin.js'

/**
 * The isolation key, through the one definition of it (./policy/origin.ts).
 * `HandleTable`'s private `#key()` does the same for its own table, and the
 * two have to agree: `https://app.example:443` and `https://app.example` must
 * land on one grant record, not two with half the capabilities each.
 *
 * Reported as 'internal', as ./errors.ts says of a broker fault: every caller
 * is expected to have derived a real origin through `callerKeyFromSenderFrame`
 * (T3) before reaching here. Never a denial an app sees.
 */
export function canonical (origin: string): string {
  const key = isolationKeyFromUrl(origin)
  if (key === null) throw fail('internal', 'broker method called with a string that is not an origin')
  return key
}
