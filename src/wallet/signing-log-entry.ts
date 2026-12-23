// One line of the signing log. It records that a key was used, by whom and for what, and never what was signed or
// said: no payload bytes, no entropy, no plaintext, no ciphertext.

export const SIGNING_OUTCOMES = ['signed', 'rejected', 'failed'] as const
export type SigningOutcome = typeof SIGNING_OUTCOMES[number]

export interface SigningLogEntry {
  /** Milliseconds since the epoch. */
  readonly at: number
  /** The calling Principal, never the site an integration was called on behalf of; a payment's line names the paying site, as a site's own call does. */
  readonly principal: string
  /** The provider's registry id: two providers may use one account id, so an account is named by both. */
  readonly accountEntryId: string
  readonly accountId: string
  /** `sign` for `accountOperate`, `cipher` for `accountCipher`. */
  readonly kind: 'sign' | 'cipher'
  /** The request's `payloadType` for a signature; `encrypt` or `decrypt` for a cipher call. */
  readonly operation: string
  readonly scheme: string
  readonly path: string
  readonly outcome: SigningOutcome
  /** For a signature: the headline of the facts the person confirmed, as the confirmation showed it. A cipher call has none, because its text is never kept. */
  readonly headline?: string
  /** The name of the Crypto whose words `headline` is, as the confirmation gave it. Absent for words that are the browser's own. */
  readonly readBy?: string
}
