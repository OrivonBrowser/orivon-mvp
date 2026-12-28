// The checks of an Account's answer to each Bitcoin payload type, run by the wallet whoever the Account and the Crypto are. Each reads the
// request that was signed and the keys the wallet pinned for it (asked of the Account once, when the request was prepared, and never again), and
// gives back the answer a Crypto is to be handed: for a PSBT or a refund the request's own transaction with only the checked signatures written in,
// so a Crypto never sees a byte the Account added beyond a verified signature. A refusal says whose it is: the answer's, when it was judged and
// fails, or the request's, when it could not be judged (see DESIGN.md for why that decides who is struck). Each never throws.
import { schnorr } from '@noble/curves/secp256k1'
import type { SignRequest } from '../../../wallet/account.js'
import { failed, holds, unjudged } from '../../../wallet/answer-verdict.js'
import type { Verdict } from '../../../wallet/answer-verdict.js'
import { keyPaysTo, readMessageRequest, signature137Holds } from './bip137.js'
import { lowSimple, verifySimple } from './bip322.js'
import { decodeAddress, scriptKind, scriptOfKey } from './btc-address.js'
import { coinOf, KIND_OF_PURPOSE, parseBtcPath, readOwnIndexes } from './btc-paths.js'
import { readMessagePayload } from './message-frame.js'
import { ownKeyAsks, pinnedScripts } from './own-scripts.js'
import type { KeyAsk, PinnedKey } from './own-scripts.js'
import { checkPsbtAnswer } from './psbt-answer.js'
import { readPsbt } from './psbt-inspect.js'
import { finishRefund, inspectSwapRefund, parseSwapRefundPath, refundDigest } from './swap-refund.js'

/** What a Bitcoin check reads of the request: the key it was signed under, the transaction or message, and the indexes a payment names. */
export type BtcAnswerRequest = Pick<SignRequest, 'scheme' | 'path' | 'payload' | 'ownIndexes'>

const SIGNATURE_BYTES = 64
const sameBytes = (left: Uint8Array, right: Uint8Array): boolean => left.length === right.length && left.every((byte, at) => byte === right[at])

/** The keys the check of a PSBT reads: those whose scripts the person owns for the request. A request whose path or indexes are no Bitcoin ones names none, and its check refuses it. */
export function psbtKeys (request: BtcAnswerRequest): KeyAsk[] {
  const parts = parseBtcPath(request.path)
  const named = readOwnIndexes(request.ownIndexes)
  return parts === null || named === null ? [] : ownKeyAsks(parts, named)
}

/** The keys the check of a message or of a refund reads: the one at the request's own path. */
export const keyAtPath = (request: BtcAnswerRequest): KeyAsk[] => [{ scheme: request.scheme, path: request.path }]

/**
 * The PSBT of `request` with the signatures of `answer` written in, when every one is on an input of the person's and verifies; the scripts the
 * person owns are those of the keys pinned for the request's own receive and change index and for each index the request names.
 */
export function psbtAnswer (request: BtcAnswerRequest, pinned: PinnedKey, answer: Uint8Array): Verdict<Uint8Array> {
  try {
    const parts = parseBtcPath(request.path)
    const named = readOwnIndexes(request.ownIndexes)
    if (parts === null || named === null) return unjudged('request-not-bitcoin')
    const owned = pinnedScripts(parts, pinned, named)
    if (owned === null) return unjudged('key-not-pinned')
    const judged = checkPsbtAnswer(request.payload, owned, answer)
    return judged.ok ? holds(judged.psbt) : { ok: false, side: judged.side, reason: judged.reason }
  } catch {
    return unjudged('unjudgeable')
  }
}

/**
 * `answer` when it proves control of the address the request names for that message, and that address is the one of the key pinned at the request's path.
 * The witness that comes back has the low S: a high one is still the key's signature and is rewritten, never refused, so that the signer's choice of
 * half is not a bit it can hand on.
 */
export function messageAnswer (request: BtcAnswerRequest, pinned: PinnedKey, answer: Uint8Array): Verdict<Uint8Array> {
  try {
    const frame = readMessagePayload(request.payload)
    const decoded = frame === null ? null : decodeAddress(frame.address)
    const parts = parseBtcPath(request.path)
    const kind = decoded === null ? null : scriptKind(decoded.script)
    if (frame === null || decoded === null || parts === null || (kind !== 'p2wpkh' && kind !== 'p2tr')) return unjudged('request-unreadable')
    if (KIND_OF_PURPOSE[parts.purpose] !== kind || parts.coin !== coinOf(decoded.network)) return unjudged('request-mismatch')
    const key = pinned(request.scheme, request.path)
    if (key === undefined) return unjudged('key-not-pinned')
    if (key === null) return unjudged('key-not-given')
    const script = scriptOfKey(key, kind)
    if (script === null || !sameBytes(script, decoded.script)) return unjudged('address-not-key')
    if (!verifySimple(frame.address, frame.message, answer)) return failed('signature')
    const low = lowSimple(answer)
    return low !== null && verifySimple(frame.address, frame.message, low) ? holds(low) : unjudged('unjudgeable')
  } catch {
    return unjudged('unjudgeable')
  }
}

/**
 * `answer` when it is the BIP-137 signature of the request's message by the key pinned at the request's path, that key pays to the address the request
 * names, and the header is in the range of that address's type. A Taproot address has no such signature, so a request for one cannot be judged. The
 * signature has one layout (65 bytes, a header, then r and s with a low S), so there is no choice of S for the signer to carry out, and it is handed on as it is.
 */
export function bip137Answer (request: BtcAnswerRequest, pinned: PinnedKey, answer: Uint8Array): Verdict<Uint8Array> {
  try {
    const read = readMessageRequest(request)
    if (!read.ok) return unjudged(`request-${read.reason}`)
    const key = pinned(request.scheme, request.path)
    if (key === undefined) return unjudged('key-not-pinned')
    if (key === null) return unjudged('key-not-given')
    if (!keyPaysTo(key, read.kind, read.script)) return unjudged('address-not-key')
    return signature137Holds(read.message, read.kind, key, answer) ? holds(answer) : failed('signature')
  } catch {
    return unjudged('unjudgeable')
  }
}

/**
 * The refund of `request` with the Schnorr signature of `answer` written in, when the key pinned at the request's refund path is the
 * one the refund's leaf names and signed the digest of that refund. The leaf and the control block are the request's own, rebuilt here.
 */
export function refundAnswer (request: BtcAnswerRequest, pinned: PinnedKey, answer: Uint8Array): Verdict<Uint8Array> {
  try {
    if (parseSwapRefundPath(request.path) === null) return unjudged('request-not-refund')
    const key = pinned(request.scheme, request.path)
    if (key === undefined) return unjudged('key-not-pinned')
    if (key === null || key.length !== 33) return unjudged('key-not-given')
    const read = inspectSwapRefund(request.payload, key)
    if (!read.ok) return unjudged('request-unreadable')
    const signature = readPsbt(answer)?.getInput(0).finalScriptWitness?.[0]
    if (signature === undefined) return failed('unreadable')
    if (signature.length !== SIGNATURE_BYTES || !schnorr.verify(signature, refundDigest(read), key.subarray(1))) return failed('signature')
    return holds(finishRefund(read, signature))
  } catch {
    return unjudged('unjudgeable')
  }
}
