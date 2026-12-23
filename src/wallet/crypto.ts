// The Crypto: the one implementation of a crypto code. It holds no key. It says which keys it needs (`requires`),
// turns a public key into an address, turns a site's call into a request the Account can sign, and turns the
// signature back into what the site asked for.

import type { StandardCode } from '../contracts/index.js'
import { requiresOf } from '../standards/coins/index.js'
import type { SignRequest } from './account.js'
import type { BtcDecoderContext } from './btc/btc-decoder.js'
import type { EthDecoderContext } from './eth/eth-decoder.js'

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

/** The keys a Crypto of `code` asks for, as the code's coin file says; throws for a code with no file, which no Crypto the build ships is. */
export function coinRequires (code: string): CryptoRequires {
  const found = requiresOf(code)
  if (found === undefined) throw new Error(`no coin file for ${code}`)
  return found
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
 * `bad-signature`: what `finish` says of an answer that is not the Account's signature of the request by the key it is held to.
 */
export type CryptoRefusal = 'unsupported-operation' | 'bad-arguments' | 'unavailable' | 'failed' | 'sighash' | 'bad-signature'

/** A key the wallet asked the Account for while it prepared a request, as the Account gave it: what a check of the answer is held to. */
export interface AnsweredKey {
  readonly scheme: string
  readonly path: string
  readonly publicKey: Uint8Array
}

/** The facts the person reads of a request: a headline, rows of a label and a value, and cautions. Plain text, bounded when a Crypto's. */
export interface CryptoFacts {
  readonly headline: string
  readonly rows: readonly { readonly label: string, readonly value: string }[]
  readonly chips: readonly { readonly kind: 'danger' | 'caution', readonly text: string }[]
}

/** What only the wallet knows about the request in hand, which a Crypto the browser's own code implements reads it with; an installed Crypto is told none of it. */
export interface ReadHints {
  readonly btc?: BtcDecoderContext
  readonly eth?: EthDecoderContext
}

export type ReadResult = { readonly ok: true, readonly facts: CryptoFacts } | { readonly ok: false, readonly reason: CryptoRefusal }

/** Who read the facts of a request: the row of the Crypto, and whether its words are the browser's own (a Crypto the browser implements) or an integration's, drawn as quoted. */
export interface CryptoIdentity {
  readonly id: string
  readonly name: string
  readonly browser: boolean
}

/**
 * What `prepare` hands back: the request, and `carry`, plain data kept for `finish`. The facts the person is shown are
 * what `read` of the same Crypto answers for `request`, drawn under its name, never as the browser's own words.
 */
export interface PreparedOperation {
  readonly request: SignRequest
  readonly carry?: PlainValue
}

export type PrepareResult = ({ readonly ok: true } & PreparedOperation) | { readonly ok: false, readonly reason: CryptoRefusal }
/** Why a Crypto says a payment cannot be priced or built. `held`: a coin of an earlier send that may still be mined keeps it from being made. */
export const MONEY_REFUSALS = ['fee-short', 'input-short', 'fee-unreadable', 'fee-too-high', 'held', 'other'] as const
export type MoneyRefusal = (typeof MONEY_REFUSALS)[number]

export type FinishResult = { readonly ok: true, readonly result: PlainValue } | { readonly ok: false, readonly reason: CryptoRefusal }

/**
 * A Crypto the browser's own code implements, which keeps no reading of a request: `read` comes from the adapter that wraps it (`src/main/wallet/builtin-adapter.ts`),
 * which also stands for its row.
 */
export interface CoreCrypto {
  readonly code: StandardCode
  readonly requires: CryptoRequires
  /** The address of a public key, or null when the key cannot be encoded for the code. */
  addressFromKey: (publicKey: Uint8Array, request: AddressRequest) => Promise<string | null>
  prepare: (operation: CryptoOperation, from: SigningSource) => Promise<PrepareResult>
  /** `keys` are the keys asked for the request, as the Account gave them; a Crypto that checks the answer is held to them and answers `bad-signature` when it fails the check. */
  finish: (operation: CryptoOperation, carry: PlainValue | undefined, signature: Uint8Array, keys?: readonly AnsweredKey[]) => Promise<FinishResult>
}

export interface CryptoProvider extends CoreCrypto {
  readonly by: CryptoIdentity
  /**
   * The facts of `request`, which this Crypto prepared: what the sheet draws under its name. `keys` are the keys the wallet pinned for the request, as the Account gave them: a coin whose
   * facts depend on which keys are the person's (the outputs that return to it) reads them there, never from the request's own claims.
   */
  read: (request: SignRequest, hints?: ReadHints, keys?: readonly AnsweredKey[]) => Promise<ReadResult>
}
