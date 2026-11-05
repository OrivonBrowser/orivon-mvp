// What the main process and the account signer say to each other over its parent port. Plain data only: it is
// structured-cloned. `unlock` is the one message that carries a secret, and nothing the signer sends back does.
import { MAX_OWN_INDEXES_PER_REQUEST } from '../../wallet/account.js'
import type { AccountRefusal, CipherDirection } from '../../wallet/account.js'

/** The name Electron gives the process, which a crash record shows. */
export const SIGNER_SERVICE_NAME = 'Orivon account signer'

/** The largest payload a signature request carries, the same cap the decoders hold. */
export const MAX_SIGN_PAYLOAD_BYTES = 262_144
/** The largest answer: a signed PSBT is larger than the one asked for. */
export const MAX_REPLY_BYTES = 1_048_576
export const MAX_UNLOCKED_ACCOUNTS = 64
const MAX_ID_CHARS = 64
export const MAX_WORD_CHARS = 64
export const MAX_PATH_CHARS = 1024
/** The sizes of entropy BIP-39 defines, in hexadecimal characters. */
const ENTROPY_HEX = /^(?:[0-9a-f]{32}|[0-9a-f]{40}|[0-9a-f]{48}|[0-9a-f]{56}|[0-9a-f]{64})$/

export type SignerJob =
  | { readonly kind: 'get-key', readonly scheme: string, readonly path: string }
  | { readonly kind: 'sign', readonly scheme: string, readonly path: string, readonly payloadType: string, readonly payload: Uint8Array, readonly context: { readonly chain?: string, readonly network?: string }, readonly ownIndexes?: readonly number[] }
  | { readonly kind: 'nip44', readonly direction: CipherDirection, readonly path: string, readonly peerPublicKey: Uint8Array, readonly payload: Uint8Array }

export type ToSigner =
  | { readonly type: 'start', readonly config: Record<string, never> }
  | { readonly type: 'unlock', readonly id: number, readonly accountId: string, readonly entropyHex: string }
  | { readonly type: 'request', readonly id: number, readonly accountId: string, readonly job: SignerJob }
  /** Zeroes every seed. */
  | { readonly type: 'lock' }

export type SignerRefusal = Extract<AccountRefusal, 'locked' | 'unsupported' | 'path-not-served' | 'payload-too-large' | 'failed'>
const REFUSALS: readonly string[] = ['locked', 'unsupported', 'path-not-served', 'payload-too-large', 'failed']

export type SignerResult =
  | { readonly kind: 'unlock' }
  | { readonly kind: 'get-key', readonly publicKey: Uint8Array }
  | { readonly kind: 'sign', readonly signature: Uint8Array }
  | { readonly kind: 'nip44', readonly direction: CipherDirection, readonly output: Uint8Array }

export type SignerReply =
  | { readonly ok: true, readonly result: SignerResult }
  /** `detail` is a fixed word of the signer's own about why (`unproven`, `bad-public-key`), never taken from a payload. */
  | { readonly ok: false, readonly reason: SignerRefusal, readonly detail?: string }

export type FromSigner =
  /** `sealed`: no global the process could reach a network through is left in it. */
  | { readonly type: 'ready', readonly sealed: boolean }
  | ({ readonly type: 'reply', readonly id: number } & SignerReply)

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null
const isId = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
const isText = (value: unknown, limit: number): value is string => typeof value === 'string' && value !== '' && value.length <= limit
const isBytes = (value: unknown, limit: number): value is Uint8Array => value instanceof Uint8Array && value.byteLength <= limit
const isOwnIndex = (value: unknown): boolean => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value < 2 ** 31
/** By place: `every` passes over a hole in the list, and a hole is no index. */
function isIndexList (value: unknown): boolean {
  if (!Array.isArray(value) || value.length > MAX_OWN_INDEXES_PER_REQUEST) return false
  for (let at = 0; at < value.length; at += 1) if (!isOwnIndex((value as unknown[])[at])) return false
  return true
}

function isJob (job: unknown): job is SignerJob {
  if (!isRecord(job)) return false
  if (job['kind'] === 'get-key') return isText(job['scheme'], MAX_WORD_CHARS) && isText(job['path'], MAX_PATH_CHARS)
  if (job['kind'] === 'sign') {
    const context = job['context']
    return isText(job['scheme'], MAX_WORD_CHARS) && isText(job['path'], MAX_PATH_CHARS) && isText(job['payloadType'], MAX_WORD_CHARS) &&
      isBytes(job['payload'], MAX_SIGN_PAYLOAD_BYTES) &&
      isRecord(context) && Object.keys(context).every((key) => (key === 'chain' || key === 'network') && isText(context[key], MAX_WORD_CHARS)) &&
      (job['ownIndexes'] === undefined || isIndexList(job['ownIndexes']))
  }
  if (job['kind'] === 'nip44') {
    return (job['direction'] === 'encrypt' || job['direction'] === 'decrypt') && isText(job['path'], MAX_PATH_CHARS) &&
      isBytes(job['peerPublicKey'], 64) && isBytes(job['payload'], MAX_SIGN_PAYLOAD_BYTES)
  }
  return false
}

/** Whether `message` is one the signer acts on. Anything else is dropped without an answer, so the sender's timeout is what ends it. */
export function isToSigner (message: unknown): message is ToSigner {
  if (!isRecord(message)) return false
  switch (message['type']) {
    case 'start': return true
    case 'lock': return true
    case 'unlock': return isId(message['id']) && isText(message['accountId'], MAX_ID_CHARS) && typeof message['entropyHex'] === 'string' && ENTROPY_HEX.test(message['entropyHex'])
    case 'request': return isId(message['id']) && isText(message['accountId'], MAX_ID_CHARS) && isJob(message['job'])
    default: return false
  }
}

function isResult (result: unknown): result is SignerResult {
  if (!isRecord(result)) return false
  switch (result['kind']) {
    case 'unlock': return true
    case 'get-key': return isBytes(result['publicKey'], 33)
    case 'sign': return isBytes(result['signature'], MAX_REPLY_BYTES)
    case 'nip44': return (result['direction'] === 'encrypt' || result['direction'] === 'decrypt') && isBytes(result['output'], MAX_REPLY_BYTES)
    default: return false
  }
}

/** Whether `message` is one the signer may post. The main process checks it, never merely casts it. */
export function isFromSigner (message: unknown): message is FromSigner {
  if (!isRecord(message)) return false
  if (message['type'] === 'ready') return typeof message['sealed'] === 'boolean'
  if (message['type'] !== 'reply' || !isId(message['id'])) return false
  if (message['ok'] === true) return isResult(message['result'])
  return message['ok'] === false && typeof message['reason'] === 'string' && REFUSALS.includes(message['reason']) &&
    (message['detail'] === undefined || isText(message['detail'], MAX_WORD_CHARS))
}
