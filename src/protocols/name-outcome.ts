// What the name chain answers for a host, and so where a front sends it: to the verifier, to an address, or to the
// built-in engine. The verifier host decides it; main's fronts act on it.

import type { ResolutionFailure } from './resolution/records.js'

/** Why the chain ended without anything a front can dial; the verifier serves the page that says so. */
export type NameStop = ResolutionFailure | 'stopped' | 'revoked'

/**
 * The outcome for one host. A front still checks each address of an `address` outcome is public before it dials. `provedBy` of an `address`: the handles main gave the providers the
 * answering resolver's own reads went through, which main named and the resolver did not, so the page can be held to the lowest of what they are rated at, as a page whose records
 * were read through them is. Absent when no read of the resolver's was proven by a provider.
 */
export type NameOutcome =
  | { readonly kind: 'content' }
  | { readonly kind: 'address', readonly addresses: readonly string[], readonly provedBy?: readonly string[] }
  | { readonly kind: 'engine' }
  | { readonly kind: 'stop', readonly reason: NameStop }
