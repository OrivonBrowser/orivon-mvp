// The refund of a swap's lockup through the script path: the PSBT that spends one outpoint through the refund leaf, the checks every reader
// of it makes, and the signature the leaf takes. The keys of a refund are the browser's own (`swapRefundPath`) and sign this payload and
// nothing else: no other PSBT is signed with them, and this payload is signed with no other key. Pure functions over bytes.
import { sha256 } from '@noble/hashes/sha2.js'
import { Script, SigHash, Transaction, utils } from '@scure/btc-signer'
import { dustLimit } from './btc-address.js'
import { SWAP_REFUND_CHAIN } from './btc-address-lists.js'
import { pathSegments, readPsbt } from './psbt-inspect.js'

/** The payload type a refund is asked of an Account with. */
export const BTC_SWAP_REFUND = 'btc-swap-refund'

/** The sequence of a refund input: below the final value, so the transaction's time lock counts, and not the highest below it, so it can be replaced. */
export const REFUND_SEQUENCE = 0xfffffffd
/** The highest fee rate a refund is built or signed at, in satoshis per virtual byte. */
export const MAX_REFUND_FEE_RATE = 500
/** The version of a tapscript leaf (BIP-342). */
const TAP_LEAF_VERSION = 0xc0
const BLOCK_HEIGHT_CEILING = 500_000_000
const HARDENED = 0x80000000
const SIGNATURE_BYTES = 64
const CONTROL_BLOCK_BYTES = 65

/** The script the person spends alone, from `height` on: the leaf of a swap's tree that takes the coins back. */
export function refundLeaf (refundPublicKey: Uint8Array, height: number): Uint8Array {
  return Script.encode([refundPublicKey.subarray(1), 'CHECKSIGVERIFY', height, 'CHECKLOCKTIMEVERIFY'])
}

const TEXT = new TextEncoder()

/** A BIP-340 tagged hash. */
function tagged (tag: string, ...parts: Uint8Array[]): Uint8Array {
  const prefix = sha256(TEXT.encode(tag))
  return sha256(utils.concatBytes(prefix, prefix, ...parts))
}

/** The hash of a tapscript leaf; the leaves of a swap are far below the length a single byte of size covers. */
function leafHash (script: Uint8Array): Uint8Array {
  if (script.length > 252) throw new RangeError('a leaf of a swap is a few dozen bytes')
  return tagged('TapLeaf', Uint8Array.of(TAP_LEAF_VERSION, script.length), script)
}

/** What of a swap's tree a refund is built from. All of it was rebuilt by the browser before any coins were locked. */
export interface RefundTree {
  /** The 33-byte key the refund leaf names. */
  readonly refundPublicKey: Uint8Array
  readonly timeoutBlockHeight: number
  /** The 32-byte internal key of the output: the aggregate of the service's key and the refund key. */
  readonly internalKey: Uint8Array
  /** The other leaf of the tree, whose hash is the sibling of the refund leaf. */
  readonly claimLeaf: Uint8Array
}

/** The outpoint a refund spends. */
export interface Lockup {
  /** The transaction id in the order a person reads it. */
  readonly txid: string
  readonly vout: number
  readonly sats: bigint
}

export interface RefundOutput {
  readonly outputKey: Uint8Array
  readonly parity: number
  readonly controlBlock: Uint8Array
  readonly leaf: Uint8Array
  readonly sibling: Uint8Array
}

/** The Taproot output the tree commits to, and the control block that proves the refund leaf is in it. */
export function refundOutput (tree: RefundTree): RefundOutput {
  const leaf = refundLeaf(tree.refundPublicKey, tree.timeoutBlockHeight)
  const sibling = leafHash(tree.claimLeaf)
  return outputOf(tree.internalKey, leaf, sibling)
}

function outputOf (internalKey: Uint8Array, leaf: Uint8Array, sibling: Uint8Array): RefundOutput {
  const [low, high] = [leafHash(leaf), sibling].sort(utils.compareBytes) as [Uint8Array, Uint8Array]
  const [outputKey, parity] = utils.taprootTweakPubkey(internalKey, tagged('TapBranch', low, high))
  const controlBlock = new Uint8Array(CONTROL_BLOCK_BYTES)
  controlBlock[0] = TAP_LEAF_VERSION + parity
  controlBlock.set(internalKey, 1)
  controlBlock.set(sibling, 33)
  return { outputKey, parity, controlBlock, leaf, sibling }
}

const scriptOf = (outputKey: Uint8Array): Uint8Array => Uint8Array.from([0x51, 0x20, ...outputKey])
const sameBytes = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((byte, at) => byte === b[at])

/** Virtual bytes of the finished refund: one input with a three-item witness, one output of `payScript`. */
function refundVBytes (leaf: Uint8Array, payScript: Uint8Array): number {
  const base = 4 + 1 + 41 + 1 + 8 + 1 + payScript.length + 4
  const witness = 1 + (1 + SIGNATURE_BYTES) + (1 + leaf.length) + (1 + CONTROL_BLOCK_BYTES)
  return Math.ceil((base * 4 + 2 + witness) / 4)
}

export type RefundBuild =
  | { readonly ok: true, readonly psbt: Uint8Array, readonly feeSats: bigint }
  | { readonly ok: false, readonly reason: 'fee-rate' | 'dust' | 'tree' }

/**
 * The refund of `lockup` to `payScript` at `feeRate`. It spends that outpoint alone, sets the time lock to the swap's height and the
 * sequence to `REFUND_SEQUENCE`, and carries the leaf and its control block for the signature. `outputKey` is what the lockup's own
 * output pays to: a tree that does not commit to it builds nothing.
 */
export function buildSwapRefund (tree: RefundTree, outputKey: Uint8Array, lockup: Lockup, payScript: Uint8Array, feeRate: number): RefundBuild {
  if (!(feeRate >= 1 && feeRate <= MAX_REFUND_FEE_RATE)) return { ok: false, reason: 'fee-rate' }
  const built = refundOutput(tree)
  if (!sameBytes(built.outputKey, outputKey)) return { ok: false, reason: 'tree' }
  const feeSats = BigInt(Math.ceil(feeRate * refundVBytes(built.leaf, payScript)))
  const paid = lockup.sats - feeSats
  if (paid < BigInt(dustLimit(payScript))) return { ok: false, reason: 'dust' }
  const tx = new Transaction({ allowUnknownOutputs: true, disableScriptCheck: true, lockTime: tree.timeoutBlockHeight })
  tx.addInput({
    txid: lockup.txid,
    index: lockup.vout,
    sequence: REFUND_SEQUENCE,
    witnessUtxo: { script: scriptOf(built.outputKey), amount: lockup.sats },
    tapInternalKey: tree.internalKey,
    tapLeafScript: [[{ version: TAP_LEAF_VERSION + built.parity, internalKey: tree.internalKey, merklePath: [built.sibling] }, Uint8Array.from([...built.leaf, TAP_LEAF_VERSION])]]
  })
  tx.addOutput({ script: payScript, amount: paid })
  return { ok: true, psbt: tx.toPSBT(0), feeSats }
}

export type RefundRefusal = 'unreadable' | 'shape' | 'leaf' | 'tree' | 'locktime' | 'sequence' | 'amount' | 'fee'

export interface InspectedRefund {
  readonly tx: Transaction
  readonly leaf: Uint8Array
  readonly controlBlock: Uint8Array
  readonly outputKey: Uint8Array
  readonly height: number
  readonly inputSats: bigint
  readonly feeSats: bigint
  /** The script of the one output. */
  readonly payScript: Uint8Array
  readonly paySats: bigint
}

export type RefundReading = ({ readonly ok: true } & InspectedRefund) | { readonly ok: false, readonly reason: RefundRefusal }

const refused = (reason: RefundRefusal): RefundReading => ({ ok: false, reason })

/**
 * Reads a PSBT as the refund of a swap and says what it is, or why it is not one: one input that names only the refund leaf of
 * `refundPublicKey` and a control block that puts that leaf in the output being spent, the time lock the leaf demands, a sequence that lets
 * it count, and one output. Where that output goes is for the reader to judge; the amounts are bounded here.
 */
export function inspectSwapRefund (bytes: Uint8Array, refundPublicKey: Uint8Array): RefundReading {
  const tx = readPsbt(bytes)
  if (tx === null) return refused('unreadable')
  if (tx.inputsLength !== 1 || tx.outputsLength !== 1) return refused('shape')
  const input = tx.getInput(0)
  const entries = input.tapLeafScript
  if (entries === undefined || entries.length !== 1 || input.witnessUtxo === undefined) return refused('shape')
  const [control, withVersion] = entries[0] as NonNullable<typeof entries>[number]
  const leaf = withVersion.subarray(0, -1)
  if (withVersion[withVersion.length - 1] !== TAP_LEAF_VERSION || (control.version & 0xfe) !== TAP_LEAF_VERSION || control.merklePath.length !== 1) return refused('tree')
  const height = tx.lockTime
  if (height <= 0 || height >= BLOCK_HEIGHT_CEILING) return refused('locktime')
  if (!sameBytes(leaf, refundLeaf(refundPublicKey, height))) return refused('leaf')
  if (input.sequence !== REFUND_SEQUENCE) return refused('sequence')
  const sibling = control.merklePath[0] as Uint8Array
  if (control.internalKey.length !== 32 || sibling.length !== 32) return refused('tree')
  let built: RefundOutput
  try {
    built = outputOf(control.internalKey, leaf, sibling)
  } catch {
    return refused('tree')
  }
  if (control.version !== TAP_LEAF_VERSION + built.parity || !sameBytes(input.witnessUtxo.script, scriptOf(built.outputKey))) return refused('tree')
  if (input.sighashType !== undefined && input.sighashType !== SigHash.DEFAULT) return refused('shape')
  const output = tx.getOutput(0)
  const payScript = output.script
  const paySats = output.amount
  if (payScript === undefined || paySats === undefined) return refused('shape')
  const inputSats = input.witnessUtxo.amount
  if (paySats < BigInt(dustLimit(payScript)) || paySats > inputSats) return refused('amount')
  const feeSats = inputSats - paySats
  if (feeSats > BigInt(MAX_REFUND_FEE_RATE) * BigInt(refundVBytes(leaf, payScript))) return refused('fee')
  return { ok: true, tx, leaf, controlBlock: built.controlBlock, outputKey: built.outputKey, height, inputSats, feeSats, payScript, paySats }
}

/** The derivation parts of a refund key's path. */
export interface RefundPath {
  readonly coin: 0 | 1
  readonly index: number
}

/** `m/84'/0'/0'/2/5` as its parts, or null for every other path: the refund keys are on a chain of their own, and no other path is one. */
export function parseSwapRefundPath (path: string): RefundPath | null {
  const segments = pathSegments(path)
  if (segments === null || segments.length !== 5) return null
  const [purpose, coin, account, chain, index] = segments as [number, number, number, number, number]
  if (purpose !== HARDENED + 84 || (coin !== HARDENED && coin !== HARDENED + 1) || account !== HARDENED || chain !== SWAP_REFUND_CHAIN || index >= HARDENED) return null
  return { coin: coin === HARDENED ? 0 : 1, index }
}

/** The digest the refund leaf's signature commits to: the BIP-341 script-path hash of the one input, with the default sighash. */
export function refundDigest (read: InspectedRefund): Uint8Array {
  const script = (read.tx.getInput(0).witnessUtxo as { script: Uint8Array }).script
  return read.tx.preimageWitnessV1(0, [script], SigHash.DEFAULT, [read.inputSats], undefined, read.leaf, TAP_LEAF_VERSION)
}

/** The PSBT with the finished witness (signature, leaf, control block) written, so that its transaction can be extracted. */
export function finishRefund (read: InspectedRefund, signature: Uint8Array): Uint8Array {
  read.tx.updateInput(0, { finalScriptWitness: [signature, read.leaf, read.controlBlock] }, true)
  return read.tx.toPSBT(0)
}
