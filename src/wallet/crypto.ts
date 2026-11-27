// The Crypto: the one implementation of a crypto code. It holds no key. It says which keys it needs (`requires`),
// turns a public key into an address, turns a site's call into a request the Account can sign, and turns the
// signature back into what the site asked for.

import type { StandardCode } from '../contracts/index.js'
import type { SignRequest } from './account.js'

/** Data that crosses a channel unchanged: what `structuredClone` copies and a Crypto may keep between `prepare` and `finish`. */
export type PlainValue = null | boolean | number | string | Uint8Array | readonly PlainValue[] | { readonly [key: string]: PlainValue }

/**
 * The keys a Crypto will ask an Account for. `keyList` names only the coin's own subtree (`m/44'/60'/{*}` for
 * Ethereum), so an Address list or an Account for another coin never reaches it. `chain` and `network`, when set, must
 * be present and equal in an Account's descriptor.
 */
export interface CryptoRequires {
  readonly scheme: string
  readonly capabilities: readonly string[]
  readonly keyList: readonly string[]
  /** Subtrees the coin holds back though it asks for no key in them: a coin a site defines may not sign at one, which `keyList` does not say because it would make an Address list there fit the Crypto. */
  readonly reserved?: readonly string[]
  readonly chain?: string
  readonly network?: string
}

/** One call of the code, as the site made it. */
export interface CryptoOperation {
  readonly name: string
  readonly args: readonly PlainValue[]
}

/** The key a call is made from, taken from the site's address choice. */
export interface SigningSource {
  readonly accountId: string
  readonly path: string
  readonly scheme: string
  readonly address: string
}

export interface AddressRequest {
  readonly path: string
  /** The list's `format`, when the code has several encodings of one key. */
  readonly format?: string
}

/**
 * Why a Crypto refused. `unsupported-operation` and `bad-arguments`: the call itself. `unavailable` and `failed`: a source that cannot answer now. `sighash`: a Bitcoin PSBT
 * with an input to sign that names a hash type the wallet signs none of, so every signature it could get would be refused: said before any sheet, in words of its own.
 */
export type CryptoRefusal = 'unsupported-operation' | 'bad-arguments' | 'unavailable' | 'failed' | 'sighash'

/**
 * What `prepare` hands back: the request, and `carry`, plain data kept for `finish`. There is no field for facts and
 * none for hints: the facts the person is shown are decoded from `request.payload` by the code's own decoder, never
 * taken from the Crypto.
 */
export interface PreparedOperation {
  readonly request: SignRequest
  readonly carry?: PlainValue
}

export type PrepareResult = ({ readonly ok: true } & PreparedOperation) | { readonly ok: false, readonly reason: CryptoRefusal }
export type FinishResult = { readonly ok: true, readonly result: PlainValue } | { readonly ok: false, readonly reason: CryptoRefusal }

export interface CryptoProvider {
  readonly code: StandardCode
  readonly requires: CryptoRequires
  /** The address of a public key, or null when the key cannot be encoded for the code. */
  addressFromKey: (publicKey: Uint8Array, request: AddressRequest) => Promise<string | null>
  prepare: (operation: CryptoOperation, from: SigningSource) => Promise<PrepareResult>
  finish: (operation: CryptoOperation, carry: PlainValue | undefined, signature: Uint8Array) => Promise<FinishResult>
}
