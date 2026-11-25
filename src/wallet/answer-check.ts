// The one check of an Account's answer for each payload type the Wallet System signs, kept with the code of that type: the Ethereum types and
// Nostr events are held to the key the request was prepared for, and a digest to the key the Account gave for its path. The wallet's signing flow
// runs it on every answer, whoever the Account is and whoever the Crypto is, so an answer another key gave never reaches a Crypto or a coin.
// The Bitcoin types have none here: the build's own Bitcoin Crypto judges them in `finish`, and Bitcoin has no installed Crypto.
import type { SignRequest } from './account.js'
import { ethAnswerHolds } from './eth/eth-crypto.js'
import { nostrAnswerHolds, xOnlyOf } from './nostr/nostr-crypto.js'
import { digestSignatureHolds, DIGEST_PAYLOAD_TYPES } from './sign-payloads/digest.js'
import { isEthPayloadType } from './sign-payloads/eth.js'
import { NOSTR_EVENT } from './sign-payloads/nostr.js'

/** What a check reads of the request: the key the call is signed under, and the address that key has in the code's own spelling. */
export interface AnswerKey {
  readonly publicKey: Uint8Array
  readonly text: string
}

/** Whether `signature` is the Account's signature of `request` by `key`. It never throws. */
export type AnswerCheck = (request: Pick<SignRequest, 'scheme' | 'payloadType' | 'payload'>, key: AnswerKey, signature: Uint8Array) => Promise<boolean>

const ethereum: AnswerCheck = async (request, key, signature) => ethAnswerHolds(request, key.text, signature)

const nostr: AnswerCheck = async (request, key, signature) => {
  const only = xOnlyOf(key.publicKey)
  return only !== null && await nostrAnswerHolds(request.payload, only, signature)
}

const digest: AnswerCheck = async (request, key, signature) => digestSignatureHolds(request, key.publicKey, signature)

/** The check of a payload type, or undefined for a type whose answer the Wallet System does not judge here (a Bitcoin one, or none it signs). */
export function answerCheckOf (payloadType: string): AnswerCheck | undefined {
  if (isEthPayloadType(payloadType)) return ethereum
  if (payloadType === NOSTR_EVENT) return nostr
  return DIGEST_PAYLOAD_TYPES.includes(payloadType) ? digest : undefined
}
