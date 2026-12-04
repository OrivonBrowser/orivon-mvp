// The one check of an Account's answer for each payload type the Wallet System signs, kept with the code of that type: the Ethereum types and
// Nostr events are held to the key the request was prepared for, a digest to the key the Account gave for its path, and each Bitcoin type to the
// keys the wallet pinned for the request's path (its transaction's signatures, a message's address, a refund's leaf key). The wallet's signing flow
// runs it on every answer, whoever the Account is and whoever the Crypto is, so an answer another key gave never reaches a Crypto or a coin, and
// what a Crypto is handed is what the check rebuilt, never more than the signature the Account was asked for. A payload type with no check here
// is not signed through the flow at all.
import type { SignRequest } from './account.js'
import type { AnsweredKey } from './crypto.js'
import { failed, holds } from './answer-verdict.js'
import type { Verdict } from './answer-verdict.js'
import { bip137Answer, keyAtPath, messageAnswer, psbtAnswer, psbtKeys, refundAnswer } from './btc/answer-checks.js'
import type { BtcAnswerRequest } from './btc/answer-checks.js'
import type { KeyAsk, PinnedKey } from './btc/own-scripts.js'
import { ethAnswerHolds } from './eth/eth-answer.js'
import { nostrAnswerHolds } from './nostr/nostr-answer.js'
import { xOnlyOf } from './nostr/nostr-code.js'
import { BTC_BIP137, BTC_BIP322, BTC_PSBT, BTC_SWAP_REFUND } from './sign-payloads/btc.js'
import { digestSignatureHolds, DIGEST_PAYLOAD_TYPES } from './sign-payloads/digest.js'
import { isEthPayloadType } from './sign-payloads/eth.js'
import { NOSTR_EVENT } from './sign-payloads/nostr.js'

/** What a check reads of the request: the key the call is signed under, the address that key has in the code's own spelling, and the keys the wallet pinned for it. */
export interface AnswerKey {
  readonly publicKey: Uint8Array
  readonly text: string
  /** The keys the wallet asked the Account for while it prepared the request (`answerKeysOf` names them), as the Account gave them. A Bitcoin check reads the keys of the request's own account through it and asks nobody. */
  readonly pinned: PinnedKey
}

/** What a check reads of a request: what the call was signed over and under, and for Bitcoin the receive indexes it names. */
export type AnswerRequest = Pick<SignRequest, 'scheme' | 'path' | 'payloadType' | 'payload' | 'ownIndexes'>

/**
 * What the Account's answer `signature` is to the Crypto of `request`, or why it is not: `side: 'answer'` when the answer is not the Account's signature of it by the key it
 * is held to, `side: 'request'` when the request could not be judged and nothing can be said of the answer. The same bytes for a digest, an Ethereum type and a Nostr event;
 * for a Bitcoin type the request's own transaction with the checked signatures written in. It never throws.
 */
export type AnswerCheck = (request: AnswerRequest, key: AnswerKey, signature: Uint8Array) => Promise<Verdict<Uint8Array>>

/** The reason of an answer that is not the signature of its request by the key: the one thing these checks can say of it. */
const SIGNATURE = 'signature'

const ethereum: AnswerCheck = async (request, key, signature) => await ethAnswerHolds(request, key.text, signature) ? holds(signature) : failed(SIGNATURE)

const nostr: AnswerCheck = async (request, key, signature) => {
  const only = xOnlyOf(key.publicKey)
  return only !== null && await nostrAnswerHolds(request.payload, only, signature) ? holds(signature) : failed(SIGNATURE)
}

const digest: AnswerCheck = async (request, key, signature) => await digestSignatureHolds(request, key.publicKey, signature) ? holds(signature) : failed(SIGNATURE)

interface BitcoinCheck {
  readonly check: (request: BtcAnswerRequest, pinned: PinnedKey, answer: Uint8Array) => Verdict<Uint8Array>
  /** The keys the check reads, which the wallet asks the Account for before the person is asked. */
  readonly keys: (request: BtcAnswerRequest) => KeyAsk[]
}

const BITCOIN: Readonly<Record<string, BitcoinCheck>> = {
  [BTC_PSBT]: { check: psbtAnswer, keys: psbtKeys },
  [BTC_BIP322]: { check: messageAnswer, keys: keyAtPath },
  [BTC_BIP137]: { check: bip137Answer, keys: keyAtPath },
  [BTC_SWAP_REFUND]: { check: refundAnswer, keys: keyAtPath }
}

/** The check of a payload type, or undefined for a word that is no type the wallet signs. */
export function answerCheckOf (payloadType: string): AnswerCheck | undefined {
  if (isEthPayloadType(payloadType)) return ethereum
  if (payloadType === NOSTR_EVENT) return nostr
  if (Object.hasOwn(BITCOIN, payloadType)) {
    const { check } = BITCOIN[payloadType] as BitcoinCheck
    return async (request, key, signature) => await Promise.resolve(check(request, key.pinned, signature))
  }
  return DIGEST_PAYLOAD_TYPES.includes(payloadType) ? digest : undefined
}

/**
 * The keys the check of `request` reads besides the one the call is signed under. The wallet asks the Account for each once, before it asks the person, and the check
 * reads them as asked (`AnswerKey.pinned`), so that an Account that refuses a second question, or a question that fails, never makes a request unjudgeable after the
 * person confirmed it. A payload type of no Bitcoin check reads no other key.
 */
export function answerKeysOf (request: AnswerRequest): KeyAsk[] {
  return Object.hasOwn(BITCOIN, request.payloadType) ? (BITCOIN[request.payloadType] as BitcoinCheck).keys(request) : []
}

/** The most keys one request hands a Crypto's `finish`: the standard's bound. */
const MAX_ANSWERED_KEYS = 64

/**
 * The keys a Crypto's `finish` is handed with the answer: the key the call is signed under and each key the check reads (`answerKeysOf`), as the wallet pinned them from the Account
 * and never taken from the Crypto, each once. A key the Account was never asked for is not among them.
 */
export function answeredKeysOf (request: AnswerRequest, key: AnswerKey): AnsweredKey[] {
  const keys: AnsweredKey[] = [{ scheme: request.scheme, path: request.path, publicKey: key.publicKey }]
  for (const { scheme, path } of answerKeysOf(request)) {
    const pinned = key.pinned(scheme, path)
    if (!(pinned instanceof Uint8Array) || keys.some((held) => held.scheme === scheme && held.path === path)) continue
    keys.push({ scheme, path, publicKey: pinned })
  }
  return keys.slice(0, MAX_ANSWERED_KEYS)
}
