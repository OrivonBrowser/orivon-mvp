// What the name chain answers for a host, and so where a front sends it: to the verifier, to an address, or to the
// built-in engine. The verifier host decides it; main's fronts act on it.

import type { ResolutionFailure } from './resolution/records.js'

/** Why the chain ended without anything a front can dial; the verifier serves the page that says so. */
export type NameStop = ResolutionFailure | 'stopped' | 'revoked'

/** The outcome for one host. A front still checks each address of an `address` outcome is public before it dials. */
export type NameOutcome =
  | { readonly kind: 'content' }
  | { readonly kind: 'address', readonly addresses: readonly string[] }
  | { readonly kind: 'engine' }
  | { readonly kind: 'stop', readonly reason: NameStop }
