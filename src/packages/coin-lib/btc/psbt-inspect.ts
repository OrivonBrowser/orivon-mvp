// Reading a PSBT for what it spends. An input's amount counts only when something proves it (see README.md's Design
// notes), so every reader of a PSBT in the wallet goes through here instead of trusting a field it finds.
import { hex } from '@scure/base'
import { sha256 } from '@noble/hashes/sha2.js'
import { RawTx, SigHash, Transaction } from '@scure/btc-signer'
import { parsePath } from '../../../wallet/key-list.js'
import { inputVBytes, scriptKind, type ScriptKind } from './btc-address.js'

export const PSBT_MAGIC = Uint8Array.of(0x70, 0x73, 0x62, 0x74, 0xff)
/** The largest PSBT the wallet reads: the size the decoder is given at most. */
export const MAX_PSBT_BYTES = 262_144
export const MAX_PSBT_INPUTS = 100
export const MAX_PSBT_OUTPUTS = 100
const HARDENED = 0x80000000
const RBF_SEQUENCE_CEILING = 0xfffffffe

export type PsbtInput = ReturnType<Transaction['getInput']>

/** How an input's amount was established. `none` means it was not, and the fee cannot be known. */
export type AmountProof = 'previous-transaction' | 'taproot-commitment' | 'none'

export interface InputView {
  readonly index: number
  readonly outpoint: string
  readonly sequence: number
  readonly script: Uint8Array | null
  readonly kind: ScriptKind | null
  readonly amount: bigint | null
  readonly proof: AmountProof
  /** The previous transaction or the witness data contradicts itself or the outpoint. */
  readonly contradictory: boolean
  readonly sighashType: number | undefined
}

export interface OutputView {
  readonly script: Uint8Array
  readonly amount: bigint
}

export function hasPsbtMagic (bytes: Uint8Array): boolean {
  return bytes.length > PSBT_MAGIC.length && PSBT_MAGIC.every((byte, at) => bytes[at] === byte)
}

const hash256 = (bytes: Uint8Array): Uint8Array => sha256(sha256(bytes))

/** The transaction a PSBT describes, or null for bytes that are not one the wallet reads. */
export function readPsbt (bytes: Uint8Array): Transaction | null {
  if (!(bytes instanceof Uint8Array) || bytes.length > MAX_PSBT_BYTES || !hasPsbtMagic(bytes)) return null
  try {
    const tx = Transaction.fromPSBT(bytes, { allowUnknownInputs: true, allowUnknownOutputs: true, allowLegacyWitnessUtxo: true, disableScriptCheck: true, allowUnknown: true })
    if (tx.inputsLength === 0 || tx.inputsLength > MAX_PSBT_INPUTS || tx.outputsLength === 0 || tx.outputsLength > MAX_PSBT_OUTPUTS) return null
    return tx
  } catch {
    return null
  }
}

type Proven = { readonly script: Uint8Array, readonly amount: bigint } | 'contradiction' | null

/**
 * The output the previous transaction holds at the input's index, when its transaction id is the input's outpoint.
 * The id is taken from the serialisation without witnesses, which is what an outpoint names.
 */
function previousOutput (input: PsbtInput, previous: PsbtInput['nonWitnessUtxo']): Proven {
  if (previous === undefined) return null
  if (input.txid === undefined || input.index === undefined) return 'contradiction'
  const stripped = RawTx.encode({ ...previous, segwitFlag: false, witnesses: undefined })
  if (hex.encode(hash256(stripped).reverse()) !== hex.encode(input.txid)) return 'contradiction'
  const output = previous.outputs[input.index]
  if (output === undefined) return 'contradiction'
  const claimed = input.witnessUtxo
  if (claimed !== undefined && (hex.encode(claimed.script) !== hex.encode(output.script) || claimed.amount !== output.amount)) return 'contradiction'
  return { script: output.script, amount: output.amount }
}

/**
 * Attaches `raw`, the bytes of a previous transaction, as input `index`'s proof when it is the transaction the outpoint
 * names and holds the output the input claims. Returns whether it did; the PSBT is left alone otherwise.
 */
export function attachProof (tx: Transaction, index: number, raw: Uint8Array): boolean {
  try {
    const previous = RawTx.decode(raw)
    const proven = previousOutput(tx.getInput(index), previous)
    if (proven === null || proven === 'contradiction') return false
    // The id leaves witnesses out, so they prove nothing, and only make a request too large to carry.
    tx.updateInput(index, { nonWitnessUtxo: RawTx.encode({ ...previous, segwitFlag: false, witnesses: undefined }) }, true)
    return true
  } catch {
    return false
  }
}

export function viewInput (tx: Transaction, index: number): InputView {
  const input = tx.getInput(index)
  const outpoint = `${input.txid === undefined ? '' : hex.encode(input.txid)}:${String(input.index ?? -1)}`
  const base = { index, outpoint, sequence: input.sequence ?? 0xffffffff, sighashType: input.sighashType }
  const proven = previousOutput(input, input.nonWitnessUtxo)
  if (proven === 'contradiction') return { ...base, script: null, kind: null, amount: null, proof: 'none', contradictory: true }
  if (proven !== null) return { ...base, script: proven.script, kind: scriptKind(proven.script), amount: proven.amount, proof: 'previous-transaction', contradictory: false }
  const claimed = input.witnessUtxo
  if (claimed === undefined) return { ...base, script: null, kind: null, amount: null, proof: 'none', contradictory: false }
  const kind = scriptKind(claimed.script)
  // BIP-341 signs the amount of every input, so a false one makes the signature invalid instead of the fee wrong.
  if (kind === 'p2tr') return { ...base, script: claimed.script, kind, amount: claimed.amount, proof: 'taproot-commitment', contradictory: false }
  return { ...base, script: claimed.script, kind, amount: null, proof: 'none', contradictory: false }
}

/**
 * Whether the wallet signs an input of this script kind that names `type` as its hash type, or none. The signer, the judging of an
 * answer and the screen of a page's PSBT all ask this, so the three agree. A SegWit input is signed with ALL; a Taproot key-path input
 * with DEFAULT or ALL. Anything else commits to less than the whole transaction, and is a signature the person was not shown.
 */
export function signsHashType (kind: 'p2wpkh' | 'p2tr', type: number | undefined): boolean {
  return type === undefined || (kind === 'p2wpkh' ? type === SigHash.ALL : type === SigHash.DEFAULT || type === SigHash.ALL)
}

/** What a page is told when an input to sign names a hash type the wallet does not sign, whichever door its PSBT came through. */
export const HASH_TYPE_REFUSAL_WORDS = 'An input to sign names a hash type this wallet does not sign. It signs SIGHASH_ALL, and Default or All for a Taproot input.'

export function viewInputs (tx: Transaction): InputView[] {
  return Array.from({ length: tx.inputsLength }, (_, index) => viewInput(tx, index))
}

/**
 * The views to judge a fee by. A segwit v0 signature does not commit to the amount of a taproot input beside it, so when
 * the transaction holds anything but taproot inputs, a taproot amount counts only when a previous transaction proves it.
 */
export function viewInputsForFee (tx: Transaction): InputView[] {
  const views = viewInputs(tx)
  if (views.every((view) => view.kind === 'p2tr')) return views
  return views.map((view) => (view.proof === 'taproot-commitment' ? { ...view, amount: null, proof: 'none' as const } : view))
}

export function viewOutputs (tx: Transaction): OutputView[] {
  return Array.from({ length: tx.outputsLength }, (_, index) => {
    const output = tx.getOutput(index)
    return { script: output.script ?? new Uint8Array(), amount: output.amount ?? 0n }
  })
}

/**
 * Whether the transaction has the shape a BIP-322 message signature is made over: an input worth nothing and one bare OP_RETURN
 * output worth nothing. A signature of it proves a message under this key, which the sheet of a payment never shows, so the
 * wallet refuses it as a transaction; a message is signed with `signMessage`.
 */
export function isMessageProof (tx: Transaction): boolean {
  const output = tx.outputsLength === 1 ? tx.getOutput(0) : undefined
  if (output?.amount !== 0n || output.script?.length !== 1 || output.script[0] !== 0x6a) return false
  return viewInputs(tx).some((view) => view.amount === 0n)
}

export function signalsReplacement (views: readonly InputView[]): boolean {
  return views.some((view) => view.sequence < RBF_SEQUENCE_CEILING)
}

export interface Derivation {
  readonly publicKey: Uint8Array
  readonly fingerprint: number
  readonly path: string
}

/** `m/84'/0'/0'/0/5` for [84 + HARDENED, HARDENED, HARDENED, 0, 5]. */
export function pathText (segments: readonly number[]): string {
  return `m${segments.map((segment) => `/${String(segment >= HARDENED ? segment - HARDENED : segment)}${segment >= HARDENED ? '\'' : ''}`).join('')}`
}

export function pathSegments (path: string): number[] | null {
  const segments = parsePath(path)
  return segments === null ? null : segments.map((segment) => segment.index + (segment.hardened ? HARDENED : 0))
}

/** The key origins an input or an output lists, for an ECDSA key and for a taproot internal key. */
export function derivationsOf (input: Pick<PsbtInput, 'bip32Derivation' | 'tapBip32Derivation'>): { readonly ecdsa: Derivation[], readonly taproot: Derivation[] } {
  const ecdsa = (input.bip32Derivation ?? []).map(([publicKey, origin]) => ({ publicKey, fingerprint: origin.fingerprint, path: pathText(origin.path) }))
  const taproot = (input.tapBip32Derivation ?? []).map(([publicKey, origin]) => ({ publicKey, fingerprint: origin.der.fingerprint, path: pathText(origin.der.path) }))
  return { ecdsa, taproot }
}

/** Virtual bytes of the transaction once every input is signed, estimated from the shapes it spends. */
export function estimateVSize (tx: Transaction, views: readonly InputView[]): number {
  const base = tx.toBytes(false, false).length
  let witness = 0
  let scriptSig = 0
  views.forEach((view, index) => {
    const input = tx.getInput(index)
    if (input.finalScriptSig !== undefined && input.finalScriptSig.length > 0) scriptSig += input.finalScriptSig.length
    if (input.finalScriptWitness !== undefined) {
      witness += input.finalScriptWitness.reduce((sum, item) => sum + item.length + 1, 1)
      return
    }
    const kind = view.kind ?? 'other'
    const total = inputVBytes(kind) * 4
    if (kind === 'p2wpkh') witness += 108
    else if (kind === 'p2tr') witness += 66
    else if (kind === 'p2sh') { scriptSig += 23; witness += 108 } else scriptSig += total / 4 - 41
  })
  const segwit = witness > 0 ? 2 : 0
  return Math.ceil((base * 4 + scriptSig * 4 + witness + segwit) / 4)
}
