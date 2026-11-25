// The checks of an Account's answer to each Bitcoin payload type, run by the wallet whoever the Account and the Crypto are. Each reads the
// request that was signed and the keys the Account gives for it (pinned by the wallet), never anything a Crypto carried, and gives back the
// answer a Crypto is to be handed: for a PSBT or a refund the request's own transaction with only the checked signatures written in, so a
// Crypto never sees a byte the Account added beyond a verified signature. Each gives null for an answer that does not hold, and never throws.
import { schnorr } from '@noble/curves/secp256k1'
import type { SignRequest } from '../account.js'
import { verifySimple } from './bip322.js'
import { keyPaysTo, readMessageRequest, signature137Holds } from './bip137.js'
import { decodeAddress, scriptKind, scriptOfKey } from './btc-address.js'
import { coinOf, KIND_OF_PURPOSE, parseBtcPath, readOwnIndexes } from './btc-paths.js'
import { readMessagePayload } from './message-frame.js'
import { ownScripts } from './own-scripts.js'
import type { ReadKey } from './own-scripts.js'
import { checkPsbtAnswer } from './psbt-answer.js'
import { readPsbt } from './psbt-inspect.js'
import { finishRefund, inspectSwapRefund, parseSwapRefundPath, refundDigest } from './swap-refund.js'

/** What a Bitcoin check reads of the request: the key it was signed under, the transaction or message, and the indexes a payment names. */
export type BtcAnswerRequest = Pick<SignRequest, 'scheme' | 'path' | 'payload' | 'ownIndexes'>

const SIGNATURE_BYTES = 64

/**
 * The PSBT of `request` with the signatures of `answer` written in, when every one is on an input of the person's and verifies; the scripts the
 * person owns are those of the keys the Account gives at the request's own receive and change index and at each index the request names.
 */
export async function psbtAnswer (request: BtcAnswerRequest, readKey: ReadKey, answer: Uint8Array): Promise<Uint8Array | null> {
  try {
    const parts = parseBtcPath(request.path)
    const named = readOwnIndexes(request.ownIndexes)
    if (parts === null || named === null) return null
    const judged = checkPsbtAnswer(request.payload, await ownScripts(parts, readKey, named), answer)
    return judged.ok ? judged.psbt : null
  } catch {
    return null
  }
}

/** `answer` when it proves control of the address the request names for that message, and that address is the one of the key the Account gives at the request's path. */
export async function messageAnswer (request: BtcAnswerRequest, readKey: ReadKey, answer: Uint8Array): Promise<Uint8Array | null> {
  try {
    const frame = readMessagePayload(request.payload)
    const decoded = frame === null ? null : decodeAddress(frame.address)
    const parts = parseBtcPath(request.path)
    const kind = decoded === null ? null : scriptKind(decoded.script)
    if (frame === null || decoded === null || parts === null || (kind !== 'p2wpkh' && kind !== 'p2tr')) return null
    if (KIND_OF_PURPOSE[parts.purpose] !== kind || parts.coin !== coinOf(decoded.network)) return null
    const key = await readKey(request.scheme, request.path)
    const script = key === null ? null : scriptOfKey(key, kind)
    if (script === null || script.length !== decoded.script.length || !script.every((byte, at) => byte === decoded.script[at])) return null
    return verifySimple(frame.address, frame.message, answer) ? answer : null
  } catch {
    return null
  }
}

/**
 * `answer` when it is the BIP-137 signature of the request's message by the key the Account gives at the request's path, that key pays to the
 * address the request names, and the header is in the range of that address's type. A Taproot address has no such signature and gets none.
 */
export async function bip137Answer (request: BtcAnswerRequest, readKey: ReadKey, answer: Uint8Array): Promise<Uint8Array | null> {
  try {
    const read = readMessageRequest(request)
    if (!read.ok) return null
    const key = await readKey(request.scheme, request.path)
    if (key === null || !keyPaysTo(key, read.kind, read.script)) return null
    return signature137Holds(read.message, read.kind, key, answer) ? answer : null
  } catch {
    return null
  }
}

/**
 * The refund of `request` with the Schnorr signature of `answer` written in, when the key the Account gives at the request's refund path is the
 * one the refund's leaf names and signed the digest of that refund. The leaf and the control block are the request's own, rebuilt here.
 */
export async function refundAnswer (request: BtcAnswerRequest, readKey: ReadKey, answer: Uint8Array): Promise<Uint8Array | null> {
  try {
    if (parseSwapRefundPath(request.path) === null) return null
    const key = await readKey(request.scheme, request.path)
    if (key === null || key.length !== 33) return null
    const read = inspectSwapRefund(request.payload, key)
    const signature = readPsbt(answer)?.getInput(0).finalScriptWitness?.[0]
    if (!read.ok || signature === undefined || signature.length !== SIGNATURE_BYTES || !schnorr.verify(signature, refundDigest(read), key.subarray(1))) return null
    return finishRefund(read, signature)
  } catch {
    return null
  }
}
