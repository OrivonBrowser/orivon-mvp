// What a payload handler is given and what it answers. The keys come from the Account's own seed; a handler asks for the
// private key at a path, uses it and zeroes it, and never keeps one.
import type { AccountRefusal, SignRequest } from '../../../wallet/account.js'

export interface SigningKeys {
  /** The fingerprint of the seed's master key, which a PSBT names the keys it holds by. */
  readonly fingerprint: number
  /** The private key at `path` (32 bytes the caller zeroes), or null when `path` is not a path of the grammar. */
  readonly privateKeyAt: (path: string) => Uint8Array | null
}

export type HandlerRefusal = Extract<AccountRefusal, 'unsupported' | 'path-not-served' | 'failed'>

/** `detail` is a fixed word of the handler's own (`unproven`), never taken from the payload. */
export type HandlerOutcome =
  | { readonly ok: true, readonly signature: Uint8Array }
  | { readonly ok: false, readonly reason: HandlerRefusal, readonly detail?: string }

export type PayloadHandler = (request: SignRequest, keys: SigningKeys) => HandlerOutcome | Promise<HandlerOutcome>
