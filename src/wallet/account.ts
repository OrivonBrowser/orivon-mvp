// The Account: the one layer that holds keys. It signs what its descriptors list, hashing the payload itself, and it
// answers a cipher call for a scheme whose secret never leaves it. Everything here crosses a channel, so every type
// is plain data (structured-clonable); a key leaves only as a public key.

import type { AccountContext, AccountDescriptor } from '../contracts/index.js'

/** The most bytes of one payload an Account is asked to sign or cipher: the proxies refuse more before the call and cap the answer by it. */
export const MAX_SIGN_PAYLOAD_BYTES = 262_144

export const ACCOUNT_STATES = ['ready', 'needs-setup', 'locked'] as const
export type AccountState = typeof ACCOUNT_STATES[number]

/** What the person sees of one account. `label` is self-asserted by whoever holds the account: it is shown stripped and bounded, never trusted. */
export interface AccountSummary {
  /** Unique within the provider. */
  readonly id: string
  /** Where the provider comes from, set by the browser from its registry row (the offering origin, or `builtin`), never read from the provider's reply. */
  readonly providerOrigin: string
  /** One of the provider's `accountTypes`. */
  readonly type: string
  readonly label: string
  readonly createdAt: number
  /** Whether the person has the means to recover it: a written-down phrase, or nothing to lose. */
  readonly backedUp: boolean
  readonly state: AccountState
}

/** The chain and network a request is made for; the Account refuses one its descriptor's context does not list. */
export type SignContext = Pick<AccountContext, 'chain' | 'network'>

/**
 * The whole payload and what it is. The Account hashes it itself, so what the person confirmed is what is signed. The
 * path and scheme come from the site's address choice, never from the Crypto or the page.
 */
export interface SignRequest {
  readonly scheme: string
  readonly path: string
  /** A word from `sign-payloads`; the Account refuses one it has no handler for. */
  readonly payloadType: string
  readonly payload: Uint8Array
  readonly context: SignContext
  /**
   * Bitcoin only: receive indexes of the request's own account, beside the request's own index, whose coins this PSBT may spend. The
   * browser's payments name them (the addresses the wallet took for the person's own receiving); no page's request carries the field, and
   * the signer signs an input at one only after deriving the key there and finding it is the one the input pays to.
   */
  readonly ownIndexes?: readonly number[]
}

/** The most indexes one request names: as many as a wallet keeps for one code. */
export const MAX_OWN_INDEXES_PER_REQUEST = 100

/** The distinct indexes of a request's `ownIndexes`, or null when the value is not a list of at most `MAX_OWN_INDEXES_PER_REQUEST` whole indexes below the hardened range. Absent is an empty list. */
export function readOwnIndexes (value: unknown): readonly number[] | null {
  if (value === undefined) return []
  if (!Array.isArray(value) || value.length > MAX_OWN_INDEXES_PER_REQUEST) return null
  // By place: `every` and `some` pass over a hole in the list, which the spread that follows would turn into an undefined index.
  for (let at = 0; at < value.length; at += 1) {
    const index: unknown = value[at]
    if (typeof index !== 'number' || !Number.isSafeInteger(index) || index < 0 || index >= 2 ** 31) return null
  }
  return [...new Set<number>(value as number[])]
}

/** The most requests one call of `accountOperateMany` carries: few enough for a device to show together, and their payloads and signatures within what one call may carry. */
export const MAX_BATCH_REQUESTS = 8

/** The capability word of a descriptor whose Account signs several requests in one call (`accountOperateMany`). */
export const SIGN_MANY = 'sign-many'

export const CIPHER_SCHEME = 'nip44-v2'
/** The limits of a cipher call of `CIPHER_SCHEME`, which every Account that offers it keeps: a plaintext runs from 1 to 65535 bytes (the length every published vector assumes), and a payload is 132 to 87472 characters of base64. */
export const MAX_PLAINTEXT_BYTES = 65_535
export const MIN_PAYLOAD_CHARS = 132
export const MAX_PAYLOAD_CHARS = 87_472
export const CIPHER_DIRECTIONS = ['encrypt', 'decrypt'] as const
export type CipherDirection = typeof CIPHER_DIRECTIONS[number]

/**
 * A cipher call whose conversation key is computed inside the Account. Encrypt takes the UTF-8 plaintext and gives the
 * payload's ASCII bytes; decrypt takes those bytes and gives the UTF-8 plaintext.
 */
export interface CipherRequest {
  readonly scheme: typeof CIPHER_SCHEME
  readonly direction: CipherDirection
  readonly path: string
  /** The other party's x-only public key, 32 bytes. */
  readonly peerPublicKey: Uint8Array
  readonly payload: Uint8Array
}

/** A request for the public key at a path. */
export interface KeyRequest {
  readonly scheme: string
  readonly path: string
}

export type AccountRefusal =
  | 'unknown-account'
  | 'locked'
  | 'needs-setup'
  | 'unsupported'
  | 'path-not-served'
  | 'payload-too-large'
  | 'rejected'
  | 'not-removable'
  | 'bad-signature'
  | 'failed'

export interface Refused {
  readonly ok: false
  readonly reason: AccountRefusal
}

export type KeyResult = { readonly ok: true, readonly publicKey: Uint8Array } | Refused
export type SignResult = { readonly ok: true, readonly signature: Uint8Array } | Refused
/** One signature for each request of a batch, in the order asked, or nothing: a batch is all or none. */
export type SignManyResult = { readonly ok: true, readonly signatures: readonly Uint8Array[] } | Refused
export type CipherResult =
  | { readonly ok: true, readonly direction: 'encrypt', readonly ciphertext: Uint8Array }
  | { readonly ok: true, readonly direction: 'decrypt', readonly plaintext: Uint8Array }
  | Refused
export type RemoveResult = { readonly ok: true } | Refused

/**
 * The call a request is made inside, which the layer above hands down and does not read. An Account that answers over a channel
 * hands it to the router as the call it serves, so the chain's party and what is left of its deadline carry over; one that answers
 * in this process ignores it.
 */
export interface CallScope {
  readonly serving?: object
  /** Ends this call when it fires, as the end of the call it serves does: the person's Cancel on the sheet that waits for the Account, or the call the question is asked for ending. */
  readonly signal?: AbortSignal
  /** Where a key read for a site's own program is held, in place of the Account's own table; `put` is false past the site's share. */
  readonly sitePins?: SitePins
}

export interface SitePins {
  readonly get: (name: string) => Uint8Array | undefined
  readonly put: (name: string, key: Uint8Array) => boolean
}

/**
 * The operations an Account performs with a secret are `accountOperate`, `accountOperateMany` and `accountCipher`; every other member
 * answers about identity (a public key, a summary) or removes an account. An Account answers `accountCipher` only when
 * a descriptor lists `nip44-v2` (`offersCipher`), and `accountOperateMany` only when the descriptor that serves each
 * request lists `sign-many` (`offersSignMany`); it says `unsupported` otherwise.
 */
export interface AccountProvider {
  /** The kinds of account this provider holds or can create. */
  accountTypes: () => Promise<readonly string[]>
  accountList: () => Promise<readonly AccountSummary[]>
  /** One descriptor for each kind of key the account holds. */
  getAccountDescriptor: (accountId: string) => Promise<readonly AccountDescriptor[]>
  /** The public key only. */
  accountGetKey: (accountId: string, request: KeyRequest, scope?: CallScope) => Promise<KeyResult>
  accountOperate: (accountId: string, request: SignRequest, scope?: CallScope) => Promise<SignResult>
  /**
   * Signs `requests` (at most `MAX_BATCH_REQUESTS`) in one call and answers one signature for each, in order, or a reason and none. The built-in Account leaves it out; an installed
   * one answers `unsupported` when a descriptor that serves a request lacks `sign-many`. The layer above checks every signature before it keeps one.
   */
  accountOperateMany?: (accountId: string, requests: readonly SignRequest[], scope?: CallScope) => Promise<SignManyResult>
  accountCipher: (accountId: string, request: CipherRequest, scope?: CallScope) => Promise<CipherResult>
  removeAccount: (accountId: string) => Promise<RemoveResult>
}
