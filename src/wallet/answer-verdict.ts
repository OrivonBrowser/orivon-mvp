// What the check of an Account's answer says. An answer that does not hold is not always the Account's fault: the request may be one the
// wallet cannot judge (a PSBT it cannot read, an input with no amount, a key it never pinned), and then nobody is to blame and nobody is
// counted against. The `reason` is a fixed word of the code that refused, never a word an answer or a request supplied.

/** Which party a refusal is about: the request the wallet made (it could not be judged), or the answer the Account gave (it was judged and failed). */
export type Side = 'request' | 'answer'

export type Verdict<T> =
  | { readonly ok: true, readonly value: T }
  | { readonly ok: false, readonly side: Side, readonly reason: string }

export const holds = <T>(value: T): Verdict<T> => ({ ok: true, value })

/** The request cannot be judged: refuse it in the generic words and leave a note, and count nothing against the Account. */
export const unjudged = (reason: string): { readonly ok: false, readonly side: 'request', readonly reason: string } => ({ ok: false, side: 'request', reason })

/** The answer was judged against a request that could be, and fails. */
export const failed = (reason: string): { readonly ok: false, readonly side: 'answer', readonly reason: string } => ({ ok: false, side: 'answer', reason })
