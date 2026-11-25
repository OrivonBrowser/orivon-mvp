// The one check of an Account's answer for each payload type the Wallet System signs, kept with the code of that type: the Ethereum types and
// Nostr events are held to the key the request was prepared for, a digest to the key the Account gave for its path, and each Bitcoin type to the
// keys the Account gives for the request's path (its transaction's signatures, a message's address, a refund's leaf key). The wallet's signing flow
// runs it on every answer, whoever the Account is and whoever the Crypto is, so an answer another key gave never reaches a Crypto or a coin, and
// what a Crypto is handed is what the check rebuilt, never more than the signature the Account was asked for. A payload type with no check here
// is not signed through the flow at all.
import type { SignRequest } from './account.js'
import { bip137Answer, messageAnswer, psbtAnswer, refundAnswer } from './btc/answer-checks.js'
import type { ReadKey } from './btc/own-scripts.js'
import { ethAnswerHolds } from './eth/eth-crypto.js'
import { nostrAnswerHolds, xOnlyOf } from './nostr/nostr-crypto.js'
import { BTC_BIP137, BTC_BIP322, BTC_PSBT, BTC_SWAP_REFUND } from './sign-payloads/btc.js'
import { digestSignatureHolds, DIGEST_PAYLOAD_TYPES } from './sign-payloads/digest.js'
import { isEthPayloadType } from './sign-payloads/eth.js'
import { NOSTR_EVENT } from './sign-payloads/nostr.js'

/** What a check reads of the request: the key the call is signed under, the address that key has in the code's own spelling, and the Account's other keys by path. */
export interface AnswerKey {
  readonly publicKey: Uint8Array
  readonly text: string
  /** The public key the Account gives at a path, as the wallet pins it; null when it gives none. A Bitcoin check reads the keys of the request's own account through it. */
  readonly readKey: ReadKey
}

/** What a check reads of a request: what the call was signed over and under, and for Bitcoin the receive indexes it names. */
export type AnswerRequest = Pick<SignRequest, 'scheme' | 'path' | 'payloadType' | 'payload' | 'ownIndexes'>

/**
 * What the Account's answer `signature` is to the Crypto of `request`, or null when the answer is not the Account's signature of it by the
 * key it is held to. The same bytes for a digest, an Ethereum type and a Nostr event; for a Bitcoin type the request's own transaction with
 * the checked signatures written in. It never throws.
 */
export type AnswerCheck = (request: AnswerRequest, key: AnswerKey, signature: Uint8Array) => Promise<Uint8Array | null>

const ethereum: AnswerCheck = async (request, key, signature) => await ethAnswerHolds(request, key.text, signature) ? signature : null

const nostr: AnswerCheck = async (request, key, signature) => {
  const only = xOnlyOf(key.publicKey)
  return only !== null && await nostrAnswerHolds(request.payload, only, signature) ? signature : null
}

const digest: AnswerCheck = async (request, key, signature) => await digestSignatureHolds(request, key.publicKey, signature) ? signature : null

const bitcoin = (check: typeof psbtAnswer): AnswerCheck => async (request, key, signature) => await check(request, key.readKey, signature)

const BITCOIN: Readonly<Record<string, AnswerCheck>> = { [BTC_PSBT]: bitcoin(psbtAnswer), [BTC_BIP322]: bitcoin(messageAnswer), [BTC_BIP137]: bitcoin(bip137Answer), [BTC_SWAP_REFUND]: bitcoin(refundAnswer) }

/** The check of a payload type, or undefined for a word that is no type the wallet signs. */
export function answerCheckOf (payloadType: string): AnswerCheck | undefined {
  if (isEthPayloadType(payloadType)) return ethereum
  if (payloadType === NOSTR_EVENT) return nostr
  if (Object.hasOwn(BITCOIN, payloadType)) return BITCOIN[payloadType]
  return DIGEST_PAYLOAD_TYPES.includes(payloadType) ? digest : undefined
}
