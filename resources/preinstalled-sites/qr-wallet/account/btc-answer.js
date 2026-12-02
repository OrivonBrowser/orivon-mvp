// The judgement of the PSBT a device answered. The device may be wrong or hostile, so what it answers is read against the request it was
// shown and only signatures that pass every rule are written, into the browser's own PSBT: nothing else of the answer reaches the
// browser. The rules are at least the browser's own (`checkPsbtAnswer` of its Bitcoin Crypto): the same unsigned transaction; new
// signatures only on the inputs the request filled; each of the form the script allows (strict DER and low-S for ECDSA, 64 or 65 bytes
// for Schnorr), over a sighash ALL (or DEFAULT for Taproot) and verified under the key at its path over the digest of its input.
// Anything else, however small, refuses the whole answer, and so does an input that was asked for and left unsigned.

import { SigHash, Script, bytesToHex, p2wpkh, schnorr, secp256k1 } from '../vendor/bitcoin.js'
import { readPsbt, sameBytes, scriptCodeOf, viewInput } from './psbt.js'

const fail = (detail) => ({ ok: false, detail })
const nonEmpty = (value) => value !== undefined && value.length > 0
const sameStack = (a, b) => (a ?? []).length === (b ?? []).length && (a ?? []).every((item, at) => sameBytes(item, (b ?? [])[at]))

/** What an input of the answer holds that the request's input did not: the only things an answer may add, or null when it added none. */
function addedTo (had, now) {
  const witness = nonEmpty(now.finalScriptWitness) && !sameStack(now.finalScriptWitness, had.finalScriptWitness) ? now.finalScriptWitness : null
  const scriptSig = nonEmpty(now.finalScriptSig) && !sameBytes(now.finalScriptSig, had.finalScriptSig) ? now.finalScriptSig : null
  const partial = (now.partialSig ?? []).filter(([key, signature]) => !(had.partialSig ?? []).some(([hadKey, hadSignature]) => sameBytes(hadKey, key) && sameBytes(hadSignature, signature)))
  const keySig = now.tapKeySig !== undefined && !sameBytes(now.tapKeySig, had.tapKeySig) ? now.tapKeySig : null
  const scriptPath = (now.tapScriptSig ?? []).some(([place, signature]) => !(had.tapScriptSig ?? []).some(([hadPlace, hadSignature]) =>
    sameBytes(hadPlace.pubKey, place.pubKey) && sameBytes(hadPlace.leafHash, place.leafHash) && sameBytes(hadSignature, signature)))
  if (witness === null && scriptSig === null && partial.length === 0 && keySig === null && !scriptPath) return null
  return { witness, scriptSig, partial, keySig, scriptPath }
}

/** The one (key, signature) an ECDSA input was given, in whichever of the forms a signer answers (partial or finalized), or null for any other shape. */
function ecdsaClaim (added, sign) {
  if (added.keySig !== null || added.scriptPath) return null
  const claims = added.partial.map(([key, signature]) => ({ key, signature }))
  if (added.witness !== null) {
    if (sign.kind === 'pkh' || added.witness.length !== 2) return null
    claims.push({ key: added.witness[1], signature: added.witness[0] })
  }
  if (added.scriptSig !== null) {
    let pushes
    try {
      pushes = Script.decode(added.scriptSig)
    } catch {
      return null
    }
    if (!pushes.every((push) => push instanceof Uint8Array)) return null
    if (sign.kind === 'pkh' && pushes.length === 2) claims.push({ key: pushes[1], signature: pushes[0] })
    else if (sign.kind !== 'sh(wpkh)' || pushes.length !== 1 || !sameBytes(pushes[0], p2wpkh(sign.publicKey).script)) return null
  }
  const [first] = claims
  if (first === undefined || !claims.every(({ key, signature }) => sameBytes(key, sign.publicKey) && sameBytes(signature, first.signature))) return null
  return first.signature
}

/** The signature of a Taproot input given as a witness or as the key-path signature, or null for any other shape. */
function taprootClaim (added) {
  if (added.scriptSig !== null || added.partial.length > 0 || added.scriptPath) return null
  const claims = []
  if (added.witness !== null) {
    if (added.witness.length !== 1) return null
    claims.push(added.witness[0])
  }
  if (added.keySig !== null) claims.push(added.keySig)
  const [first] = claims
  return first === undefined || !claims.every((signature) => sameBytes(signature, first)) ? null : first
}

/** Whether `signature` is strict DER with a low S, then the byte ALL, and holds under the key over what the input commits to. */
function ecdsaHolds (tx, sign, view, signature) {
  if (signature.length < 9 || signature.length > 73 || signature[signature.length - 1] !== SigHash.ALL) return 'sighash'
  const der = signature.subarray(0, -1)
  let parsed
  try {
    parsed = secp256k1.Signature.fromDER(der)
  } catch {
    return 'form'
  }
  if (parsed.hasHighS() || !sameBytes(parsed.toDERRawBytes(), der)) return 'form'
  if (view.script === null || (sign.kind !== 'pkh' && view.amount === null)) return 'missing-prevout'
  const digest = sign.kind === 'pkh' ? tx.preimageLegacy(view.index, view.script, SigHash.ALL) : tx.preimageWitnessV0(view.index, scriptCodeOf(sign.publicKey), SigHash.ALL, view.amount)
  return secp256k1.verify(parsed, digest, sign.publicKey, { prehash: false, lowS: true }) ? null : 'signature'
}

function schnorrHolds (tx, sign, views, signature) {
  if (signature.length !== 64 && signature.length !== 65) return 'form'
  const hashType = signature.length === 65 ? signature[64] : SigHash.DEFAULT
  if (signature.length === 65 && hashType !== SigHash.ALL) return 'sighash'
  const named = tx.getInput(sign.index).sighashType
  if (named !== undefined && named !== hashType) return 'sighash'
  const scripts = []
  const amounts = []
  for (const view of views) {
    const amount = view.amount ?? tx.getInput(view.index).witnessUtxo?.amount
    if (view.script === null || amount === undefined) return 'missing-prevout'
    scripts.push(view.script)
    amounts.push(amount)
  }
  const digest = tx.preimageWitnessV1(sign.index, scripts, hashType, amounts)
  return schnorr.verify(signature.subarray(0, 64), digest, sign.script.subarray(2)) ? null : 'signature'
}

/**
 * Judges the PSBT a device answered for a prepared request (`prepareBtcPsbt`'s result).
 * @param {{ sent: Uint8Array, original: Uint8Array, signs: Array<{ index: number, kind: string, publicKey: Uint8Array, script: Uint8Array }> }} prepared
 * @param {Uint8Array} answer the device's PSBT
 * @returns {{ ok: true, psbt: Uint8Array } | { ok: false, detail: string }} the browser's own PSBT with the checked signatures added, or why not
 */
export function judgeBtcAnswer (prepared, answer) {
  const asked = readPsbt(prepared.sent)
  const answered = readPsbt(answer)
  const original = readPsbt(prepared.original)
  if (asked === null || answered === null || original === null) return fail('answer-unreadable')
  if (bytesToHex(asked.toBytes(false, false)) !== bytesToHex(answered.toBytes(false, false))) return fail('answer-altered')
  const views = Array.from({ length: asked.inputsLength }, (_, at) => viewInput(asked, at))
  const written = []
  for (let index = 0; index < asked.inputsLength; index += 1) {
    const added = addedTo(asked.getInput(index), answered.getInput(index))
    const sign = prepared.signs.find((candidate) => candidate.index === index)
    if (sign === undefined) {
      if (added !== null) return fail('answer-signed-unasked-input')
      continue
    }
    if (added === null) return fail('answer-input-unsigned')
    const signature = sign.kind === 'tr' ? taprootClaim(added) : ecdsaClaim(added, sign)
    if (signature === null) return fail('answer-form')
    const wrong = sign.kind === 'tr' ? schnorrHolds(asked, sign, views, signature) : ecdsaHolds(asked, sign, views[index], signature)
    if (wrong !== null) return fail(`answer-${wrong}`)
    written.push({ sign, signature })
  }
  for (const { sign, signature } of written) {
    const fields = sign.kind === 'tr' ? { tapKeySig: signature } : { partialSig: [[sign.publicKey, signature]], ...(sign.kind === 'sh(wpkh)' ? { redeemScript: p2wpkh(sign.publicKey).script } : {}) }
    original.updateInput(sign.index, fields, true)
    try {
      original.finalizeIdx(sign.index)
    } catch { /* left as a partial signature, for a cosigner or a later pass */ }
  }
  return { ok: true, psbt: original.toPSBT(0) }
}
