// A PSBT read for what it spends, and the script a key pays to in each of the four forms an account holds. Nothing here signs: the request
// that is shown to a device and the check of what it answers both read a PSBT through this file, so an input's amount counts only when
// something proves it, and the script a key stands for is the library's, never written by hand.

import { RawTx, Transaction, bytesToHex, p2pkh, p2sh, p2tr, p2wpkh, ripemd160, sha256 } from '../vendor/bitcoin.js'
import { HARDENED, parsePath, pathText } from './key-list.js'

/** The most bytes of PSBT, inputs and outputs the account reads. */
export const MAX_PSBT_BYTES = 262_144
const MAX_INPUTS = 100
const MAX_OUTPUTS = 100
const MAGIC = [0x70, 0x73, 0x62, 0x74, 0xff]

export const sameBytes = (a, b) => a instanceof Uint8Array && b instanceof Uint8Array && a.length === b.length && a.every((byte, at) => byte === b[at])
export const hash160 = (bytes) => ripemd160(sha256(bytes))
const hash256 = (bytes) => sha256(sha256(bytes))

/** The transaction a PSBT describes, or null for bytes that are not one this account reads. */
export function readPsbt (bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length > MAX_PSBT_BYTES || bytes.length <= MAGIC.length || !MAGIC.every((byte, at) => bytes[at] === byte)) return null
  try {
    const tx = Transaction.fromPSBT(bytes, { allowUnknownInputs: true, allowUnknownOutputs: true, allowLegacyWitnessUtxo: true, disableScriptCheck: true, allowUnknown: true })
    return tx.inputsLength === 0 || tx.inputsLength > MAX_INPUTS || tx.outputsLength === 0 || tx.outputsLength > MAX_OUTPUTS ? null : tx
  } catch {
    return null
  }
}

/**
 * The script of a compressed public key: `wpkh` (BIP-84), `tr` (BIP-86, the key tweaked with no script tree), `sh(wpkh)` (BIP-49) or
 * `pkh` (BIP-44).
 * @param {'wpkh' | 'tr' | 'sh(wpkh)' | 'pkh'} kind
 * @param {Uint8Array} publicKey 33 bytes
 */
export function scriptOfKey (kind, publicKey) {
  switch (kind) {
    case 'wpkh': return p2wpkh(publicKey).script
    case 'sh(wpkh)': return p2sh(p2wpkh(publicKey)).script
    case 'pkh': return p2pkh(publicKey).script
    default: return p2tr(publicKey.subarray(1)).script
  }
}

/** The script a BIP-143 signature of a P2WPKH key commits to: the P2PKH script of the same key. */
export const scriptCodeOf = (publicKey) => p2pkh(publicKey).script

const isTaprootScript = (script) => script.length === 34 && script[0] === 0x51 && script[1] === 0x20

/**
 * What input `index` proves about the output it spends. `previous-transaction`: the previous transaction is there, hashes to the outpoint
 * and holds that output, so script and amount are the output's. `taproot-commitment`: only a witness output, whose amount a Taproot
 * signature commits to, so a false one makes the signature invalid instead of the fee wrong. `none`: nothing proves the amount.
 * `contradictory`: the previous transaction or the witness output disagrees with itself or with the outpoint.
 * @returns {{ index: number, script: Uint8Array | null, amount: bigint | null, proof: 'previous-transaction' | 'taproot-commitment' | 'none', contradictory: boolean, sighashType: number | undefined }}
 */
export function viewInput (tx, index) {
  const input = tx.getInput(index)
  const base = { index, sighashType: input.sighashType }
  const unproven = { ...base, script: null, amount: null, proof: 'none' }
  const previous = input.nonWitnessUtxo
  if (previous !== undefined) {
    if (input.txid === undefined || input.index === undefined) return { ...unproven, contradictory: true }
    const outpoint = hash256(RawTx.encode({ ...previous, segwitFlag: false, witnesses: undefined })).reverse()
    const output = previous.outputs[input.index]
    const claimed = input.witnessUtxo
    if (bytesToHex(outpoint) !== bytesToHex(input.txid) || output === undefined) return { ...unproven, contradictory: true }
    if (claimed !== undefined && (!sameBytes(claimed.script, output.script) || claimed.amount !== output.amount)) return { ...unproven, contradictory: true }
    return { ...base, script: output.script, amount: output.amount, proof: 'previous-transaction', contradictory: false }
  }
  const claimed = input.witnessUtxo
  if (claimed === undefined) return { ...unproven, contradictory: false }
  if (isTaprootScript(claimed.script)) return { ...base, script: claimed.script, amount: claimed.amount, proof: 'taproot-commitment', contradictory: false }
  return { ...base, script: claimed.script, amount: null, proof: 'none', contradictory: false }
}

/** The key origins an input or an output lists: for an ECDSA key, and for a Taproot internal key. Each path is the PSBT's own numbers. */
export function originsOf (item) {
  return {
    ecdsa: (item.bip32Derivation ?? []).map(([publicKey, origin]) => ({ publicKey, fingerprint: origin.fingerprint, path: origin.path })),
    taproot: (item.tapBip32Derivation ?? []).map(([publicKey, origin]) => ({ publicKey, fingerprint: origin.der.fingerprint, path: origin.der.path }))
  }
}

/** A path as the PSBT writes it, numbers with the hardened bit, as the text `m/84'/0'/0'/0/5`; null when it is not a path. */
export function textOfPath (path) {
  if (!Array.isArray(path) || path.length === 0 || path.length > 16) return null
  if (!path.every((step) => Number.isSafeInteger(step) && step >= 0 && step < 2 * HARDENED)) return null
  return pathText(path.map((step) => ({ index: step >= HARDENED ? step - HARDENED : step, hardened: step >= HARDENED })))
}

/** A path text as the numbers a PSBT writes (the hardened bit set on a hardened step); null when it is not a path. */
export function numbersOfPath (text) {
  const steps = parsePath(text)
  return steps === null ? null : steps.map(({ index, hardened }) => index + (hardened ? HARDENED : 0))
}
