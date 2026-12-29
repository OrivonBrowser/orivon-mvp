// A BIP-322 message (`btc-bip322`) signed on a device as the PSBT of its `to_sign` transaction: the browser's frame names an address and a
// message, this file builds the virtual transaction BIP-322 defines (`to_spend` commits to the message and the address's script, `to_sign`
// spends it into an OP_RETURN), shows the device that PSBT with its own key origin, and reads the signature out of the PSBT it answers.
// The answer is judged by `btc-answer.js`, the rules every Bitcoin answer is held to, and what the browser is given is the simple
// signature of BIP-322: the witness stack of the signed input, consensus-encoded. The browser verifies it again against the address.

import { RawTx, RawWitness, Transaction, bytesToHex, concatBytes, sha256 } from '../vendor/bitcoin.js'
import { Buffer, CryptoPSBT } from '../vendor/ur.js'
import { judgeBtcAnswer } from './btc-answer.js'
import { messageKey } from './btc-message.js'
import { CRYPTO_PSBT, originFor } from './btc-request.js'
import { psbtOf } from './btc-sign.js'
import { askDevice } from './device-exchange.js'
import { numbersOfPath, readPsbt } from './psbt.js'

export const BTC_BIP322 = 'btc-bip322'
/** BIP-322 simple signatures are for the two output forms of native SegWit. */
const KINDS = ['wpkh', 'tr']
const TAG = sha256(new TextEncoder().encode('BIP0322-signed-message'))
const OP_RETURN = Uint8Array.of(0x6a)

/** The BIP-340 tagged hash of the message under BIP-322's tag. */
export const messageHash = (message) => sha256(concatBytes(TAG, TAG, message))

/** `to_spend`: one input that commits to the message (OP_0 and the hash, as its script) and one output of no value to the address's script. */
export function toSpend (script, message) {
  const challenge = concatBytes(Uint8Array.of(0x00, 0x20), messageHash(message))
  return { version: 0, segwitFlag: false, inputs: [{ txid: new Uint8Array(32), index: 0xffffffff, finalScriptSig: challenge, sequence: 0 }], outputs: [{ amount: 0n, script }], lockTime: 0 }
}

/**
 * `to_sign` as a PSBT with no key origin (what the browser would hold), spending output 0 of `to_spend` into an OP_RETURN. The output it
 * spends is given both ways, as a witness output and as the previous transaction, which is what proves its amount of nothing to the
 * check of the answer; the previous transaction hashes to the outpoint, so a device that checks it finds it consistent.
 */
export function toSignTransaction (script, message) {
  const spend = toSpend(script, message)
  const tx = new Transaction({ version: 0, lockTime: 0, allowUnknownOutputs: true })
  tx.addInput({ txid: bytesToHex(sha256(sha256(RawTx.encode(spend))).reverse()), index: 0, sequence: 0, witnessUtxo: { script, amount: 0n }, nonWitnessUtxo: spend })
  tx.addOutput({ script: OP_RETURN, amount: 0n })
  return tx
}

/**
 * The request for the device, or why there is none (`reason` is what the Account answers, `detail` a word for the problem report).
 * @param {{ fingerprint: string, keys: object[] }} account
 * @param {{ scheme: string, path: string, payload: Uint8Array }} request
 */
export function prepareBip322 (account, request) {
  const key = messageKey(account, request, KINDS)
  if (!key.ok) return key
  const tx = toSignTransaction(key.script, key.message)
  const original = tx.toPSBT(0)
  const fingerprint = Number.parseInt(account.fingerprint, 16)
  tx.updateInput(0, originFor({ path: numbersOfPath(key.path), publicKey: key.publicKey, script: key.script }, key.kind, fingerprint), true)
  const sent = tx.toPSBT(0)
  return { ok: true, item: new CryptoPSBT(Buffer.from(sent)), message: key.message, sent, original, signs: [{ index: 0, kind: key.kind, path: key.path, publicKey: key.publicKey, script: key.script }] }
}

/** The witness stack of the first input of a PSBT, consensus-encoded, or null when that input is not finalized. */
function witnessOf (psbt) {
  const stack = readPsbt(psbt)?.getInput(0).finalScriptWitness
  return stack === undefined || stack.length === 0 ? null : RawWitness.encode(stack)
}

/**
 * One `btc-bip322` request: `{ ok: true, signature }` (the simple signature, the witness stack) or a refusal. `unsupported` and
 * `path-not-served` are said before the device is asked; `rejected` is the person's no; every answer the device gives that is not a
 * valid signature of the `to_sign` transaction by the key at the path is `failed`.
 * @param {{ account: object, request: object, device: import('./device.js').Device, signal?: AbortSignal, fragmentSize?: number, position?: { index: number, count: number } }} job
 * @param {(reason: string, detail: string) => void} [note]
 */
export async function signBip322 ({ account, request, device, signal, fragmentSize, position }, note = () => {}) {
  const refuse = (reason, detail) => {
    note(reason, detail)
    return { ok: false, reason }
  }
  const prepared = prepareBip322(account, request)
  if (!prepared.ok) return refuse(prepared.reason, prepared.detail)
  const answered = await askDevice(device, { item: prepared.item, accept: [CRYPTO_PSBT], message: prepared.message, ...(signal === undefined ? {} : { signal }), ...(fragmentSize === undefined ? {} : { fragmentSize }), ...(position === undefined ? {} : { position }) })
  if (!answered.ok) return refuse(answered.reason, answered.detail)
  const psbt = psbtOf(answered)
  if (psbt === null) return refuse('failed', 'answer-unreadable')
  const judged = judgeBtcAnswer(prepared, psbt)
  if (!judged.ok) return refuse('failed', judged.detail)
  const witness = witnessOf(judged.psbt)
  return witness === null ? refuse('failed', 'answer-not-finalized') : { ok: true, signature: witness }
}

/**
 * What `createOperate` takes for the `btc-bip322` payload type.
 * @param {{ note?: (reason: string, detail: string) => void }} [options]
 */
export function createBip322Handler ({ note } = {}) {
  return Object.freeze({
    handles: (request) => request?.payloadType === BTC_BIP322,
    sign: async (job) => await signBip322(job, note),
    /** The refusal this request would meet before the device is asked, or null. */
    preflight: (job) => {
      const prepared = prepareBip322(job.account, job.request)
      if (prepared.ok) return null
      note(prepared.reason, prepared.detail)
      return { ok: false, reason: prepared.reason }
    }
  })
}

/** The handler with no problem-report hook, which `createOperate` uses unless it is given another. */
export const bip322Handler = createBip322Handler()
