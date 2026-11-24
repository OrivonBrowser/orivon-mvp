// The judgement of a PSBT an Account answered. The Account is a device or a program that may be wrong or hostile: what it answers
// is read against the PSBT it was asked to sign, and only the signatures that pass every rule are written into that PSBT. The
// answer's own PSBT contributes nothing else, so no field it adds, no output it changes and no input it re-describes reaches the page.
// See DESIGN.md for why each rule is here.
import { hex } from '@scure/base'
import { schnorr, secp256k1 } from '@noble/curves/secp256k1'
import { SigHash, type Transaction } from '@scure/btc-signer'
import { hash160, scriptKind, scriptOfKey } from './btc-address.js'
import { derivationsOf, readPsbt, viewInput, type PsbtInput } from './psbt-inspect.js'

/**
 * `unreadable`: the answer or the carried PSBT is not a PSBT the wallet reads. `altered`: the answer's transaction is not the one asked.
 * `nothing-new`: it signed nothing. `missing-prevout`: an input has no output to commit to. `unsupported-input`: it signs an input of a
 * kind Orivon builds none of, or by a script path. `not-own`: it signs an input whose script is not one of the person's for this request.
 * `no-origin`: the carried PSBT names no key origin for the signing key on that input. `form`: a witness, a script or a signature of the
 * wrong shape. `sighash`: a hash type the wallet does not sign. `signature`: it does not verify under the key.
 */
export type AnswerRefusal = 'unreadable' | 'altered' | 'nothing-new' | 'missing-prevout' | 'unsupported-input' | 'not-own' | 'no-origin' | 'form' | 'sighash' | 'signature'

export type PsbtAnswer =
  | { readonly ok: true, readonly psbt: Uint8Array, readonly txHex: string | null }
  | { readonly ok: false, readonly reason: AnswerRefusal }

const refuse = (reason: AnswerRefusal): PsbtAnswer => ({ ok: false, reason })
const sameBytes = (left: Uint8Array | undefined, right: Uint8Array | undefined): boolean => left !== undefined && right !== undefined && left.length === right.length && left.every((byte, at) => byte === right[at])
const sameStack = (left: readonly Uint8Array[] | undefined, right: readonly Uint8Array[] | undefined): boolean => (left ?? []).length === (right ?? []).length && (left ?? []).every((item, at) => sameBytes(item, (right ?? [])[at]))

/** What an input of the answer holds that the carried input did not: the only things an answer may add. */
interface Added {
  readonly witness: readonly Uint8Array[] | null
  readonly scriptSig: Uint8Array | null
  readonly partial: ReadonlyArray<readonly [Uint8Array, Uint8Array]>
  readonly keySig: Uint8Array | null
  readonly scriptPath: boolean
}

function addedTo (carried: PsbtInput, answered: PsbtInput): Added | null {
  const witness = answered.finalScriptWitness !== undefined && answered.finalScriptWitness.length > 0 && !sameStack(answered.finalScriptWitness, carried.finalScriptWitness) ? answered.finalScriptWitness : null
  const scriptSig = answered.finalScriptSig !== undefined && answered.finalScriptSig.length > 0 && !sameBytes(answered.finalScriptSig, carried.finalScriptSig) ? answered.finalScriptSig : null
  const partial = (answered.partialSig ?? []).filter(([key, signature]) => !(carried.partialSig ?? []).some(([had, hadSignature]) => sameBytes(had, key) && sameBytes(hadSignature, signature)))
  const keySig = answered.tapKeySig !== undefined && !sameBytes(answered.tapKeySig, carried.tapKeySig) ? answered.tapKeySig : null
  const scriptPath = (answered.tapScriptSig ?? []).some(([place, signature]) => !(carried.tapScriptSig ?? []).some(([had, hadSignature]) => sameBytes(had.pubKey, place.pubKey) && sameBytes(had.leafHash, place.leafHash) && sameBytes(hadSignature, signature)))
  if (witness === null && scriptSig === null && partial.length === 0 && keySig === null && !scriptPath) return null
  return { witness, scriptSig, partial, keySig, scriptPath }
}

/** The script and amount input `index` spends as the carried PSBT states them, or null when it states one of them not. */
function prevoutOf (tx: Transaction, index: number): { readonly script: Uint8Array, readonly amount: bigint } | null {
  const view = viewInput(tx, index)
  if (view.contradictory || view.script === null) return null
  const amount = view.amount ?? tx.getInput(index).witnessUtxo?.amount
  return amount === undefined ? null : { script: view.script, amount }
}

type Written = { readonly kind: 'p2wpkh', readonly key: Uint8Array, readonly signature: Uint8Array } | { readonly kind: 'p2tr', readonly signature: Uint8Array }
type Judged = { readonly ok: true, readonly written: Written } | { readonly ok: false, readonly reason: AnswerRefusal }
const judged = (reason: AnswerRefusal): Judged => ({ ok: false, reason })

/** The parts of `signature` when it is DER with a low S followed by one byte: the library's reader refuses every non-canonical form of DER (the tests pin which). */
function ecdsaParts (signature: Uint8Array): { readonly hashType: number, readonly parsed: ReturnType<typeof secp256k1.Signature.fromDER> } | null {
  if (signature.length < 9 || signature.length > 73) return null
  const der = signature.subarray(0, -1)
  try {
    const parsed = secp256k1.Signature.fromDER(der)
    if (parsed.hasHighS()) return null
    return { hashType: signature[signature.length - 1] as number, parsed }
  } catch {
    return null
  }
}

/** The signatures an owned P2WPKH input was newly given, each with the key it claims, or null when the shape is not [signature, key] or a partial signature. */
function segwitClaims (added: Added, program: Uint8Array): { readonly key: Uint8Array, readonly signature: Uint8Array }[] | null {
  if (added.scriptSig !== null || added.keySig !== null) return null
  const claims: { key: Uint8Array, signature: Uint8Array }[] = []
  if (added.witness !== null) {
    const [signature, key] = added.witness
    if (added.witness.length !== 2 || signature === undefined || key === undefined) return null
    claims.push({ key, signature })
  }
  for (const [key, signature] of added.partial) claims.push({ key, signature })
  if (claims.length === 0) return null
  return claims.every(({ key }) => key.length === 33 && sameBytes(hash160(key), program)) ? claims : null
}

function judgeSegwit (carried: Transaction, index: number, added: Added, script: Uint8Array): Judged {
  const claims = segwitClaims(added, script.subarray(2))
  if (claims === null) return judged('form')
  const input = carried.getInput(index)
  const named = derivationsOf(input).ecdsa
  const first = claims[0]
  if (first === undefined || claims.some(({ key }) => !named.some((entry) => sameBytes(entry.publicKey, key)))) return judged('no-origin')
  const prevout = prevoutOf(carried, index)
  for (const { key, signature } of claims) {
    const parts = ecdsaParts(signature)
    if (parts === null) return judged('form')
    if (parts.hashType !== SigHash.ALL || (input.sighashType !== undefined && input.sighashType !== SigHash.ALL)) return judged('sighash')
    if (prevout === null) return judged('missing-prevout')
    const scriptCode = Uint8Array.of(0x76, 0xa9, 0x14, ...script.subarray(2), 0x88, 0xac)
    const digest = carried.preimageWitnessV0(index, scriptCode, SigHash.ALL, prevout.amount)
    if (!secp256k1.verify(parts.parsed, digest, key, { prehash: false, lowS: true })) return judged('signature')
  }
  return { ok: true, written: { kind: 'p2wpkh', key: first.key, signature: first.signature } }
}

/** The key-path signatures an owned Taproot input was newly given, or null when the shape is not a lone signature. */
function taprootClaims (added: Added): Uint8Array[] | null {
  if (added.scriptSig !== null || added.partial.length > 0) return null
  const claims: Uint8Array[] = []
  if (added.witness !== null) {
    const [signature] = added.witness
    if (added.witness.length !== 1 || signature === undefined) return null
    claims.push(signature)
  }
  if (added.keySig !== null) claims.push(added.keySig)
  return claims.length === 0 ? null : claims
}

function judgeTaproot (carried: Transaction, index: number, added: Added, script: Uint8Array): Judged {
  const claims = taprootClaims(added)
  if (claims === null || claims.some((signature) => signature.length !== 64 && signature.length !== 65)) return judged('form')
  const input = carried.getInput(index)
  // BIP-86: the output key is the tweak of the internal key the carried PSBT names, the key a signature is checked under.
  if (!derivationsOf(input).taproot.some((entry) => sameBytes(scriptOfKey(entry.publicKey, 'p2tr') ?? undefined, script))) return judged('no-origin')
  const named = input.sighashType
  for (const signature of claims) {
    const hashType = signature.length === 65 ? signature[64] as number : SigHash.DEFAULT
    if (signature.length === 65 && hashType !== SigHash.ALL) return judged('sighash')
    if (named !== undefined && named !== hashType) return judged('sighash')
  }
  const prevouts = Array.from({ length: carried.inputsLength }, (_, at) => prevoutOf(carried, at))
  if (prevouts.some((prevout) => prevout === null)) return judged('missing-prevout')
  const scripts = prevouts.map((prevout) => (prevout as NonNullable<typeof prevout>).script)
  const amounts = prevouts.map((prevout) => (prevout as NonNullable<typeof prevout>).amount)
  for (const signature of claims) {
    const hashType = signature.length === 65 ? SigHash.ALL : SigHash.DEFAULT
    const digest = carried.preimageWitnessV1(index, scripts, hashType, amounts)
    if (!schnorr.verify(signature.subarray(0, 64), digest, script.subarray(2))) return judged('signature')
  }
  return { ok: true, written: { kind: 'p2tr', signature: claims[0] as Uint8Array } }
}

function judgeInput (carried: Transaction, index: number, added: Added, owned: readonly Uint8Array[]): Judged {
  const view = viewInput(carried, index)
  if (view.contradictory || view.script === null) return judged('missing-prevout')
  const kind = scriptKind(view.script)
  if ((kind !== 'p2wpkh' && kind !== 'p2tr') || added.scriptPath) return judged('unsupported-input')
  const script = view.script
  if (!owned.some((entry) => sameBytes(entry, script))) return judged('not-own')
  return kind === 'p2wpkh' ? judgeSegwit(carried, index, added, script) : judgeTaproot(carried, index, added, script)
}

/**
 * Judges `answer`, the PSBT an Account returned for `sent`, the PSBT it was asked to sign. `owned` is every script the person owns for
 * this request. The answer is accepted when its transaction is `sent`'s and every signature it added is on an input of the person's
 * that `sent` names a key origin for, hashes the whole transaction, is strict and low-S DER or a BIP-340 signature of the right length,
 * and verifies under the key against the amounts `sent` states. Then `sent` comes back with those signatures finalized, and `txHex` is
 * the transaction when no other input is left to sign. Anything else, however small, refuses the whole answer.
 */
export function checkPsbtAnswer (sent: Uint8Array, owned: readonly Uint8Array[], answer: Uint8Array): PsbtAnswer {
  try {
    const carried = readPsbt(sent)
    const answered = readPsbt(answer)
    if (carried === null || answered === null) return refuse('unreadable')
    if (hex.encode(carried.toBytes(false, false)) !== hex.encode(answered.toBytes(false, false))) return refuse('altered')
    const written = new Map<number, Written>()
    for (let index = 0; index < carried.inputsLength; index += 1) {
      const added = addedTo(carried.getInput(index), answered.getInput(index))
      if (added === null) continue
      const verdict = judgeInput(carried, index, added, owned)
      if (!verdict.ok) return refuse(verdict.reason)
      written.set(index, verdict.written)
    }
    if (written.size === 0) return refuse('nothing-new')
    const result = readPsbt(sent)
    if (result === null) return refuse('unreadable')
    for (const [index, entry] of written) {
      result.updateInput(index, entry.kind === 'p2wpkh' ? { partialSig: [[entry.key, entry.signature]] } : { tapKeySig: entry.signature }, true)
      try { result.finalizeIdx(index) } catch { /* left as a signature for another party's inputs, or a later pass */ }
    }
    let txHex: string | null = null
    try { txHex = hex.encode(result.extract()) } catch { /* not every input is signed yet */ }
    return { ok: true, psbt: result.toPSBT(0), txHex }
  } catch {
    // A refusal is always safe: a PSBT the library cannot handle is not one to sign for.
    return refuse('unreadable')
  }
}
