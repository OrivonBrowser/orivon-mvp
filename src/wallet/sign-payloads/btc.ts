// Signing Bitcoin payloads: a PSBT (`btc-psbt`), a BIP-322 message (`btc-bip322`), a BIP-137 message (`btc-bip137`) and a swap's refund. The
// Account calls this with the request it was asked for and the keys of its own seed; nothing here reads the Crypto's words about the payload.
import { hex } from '@scure/base'
import { SigHash } from '@scure/btc-signer'
import { compressedPublicKey, signEcdsa, signSchnorr } from '../keys/secp256k1.js'
import { decodeAddress, hash160, scriptKind, scriptOfKey, xOnlyOf } from '../btc/btc-address.js'
import { signSimple } from '../btc/bip322.js'
import { keyPaysTo, messageDigest, messageSignature, readMessageRequest } from '../btc/bip137.js'
import { readMessagePayload } from '../btc/message-frame.js'
import { btcPath, coinOf, ECDSA_SCHEME, KIND_OF_PURPOSE, parseBtcPath, readOwnIndexes, sameAccount, SCHNORR_SCHEME, type BtcPath } from '../btc/btc-paths.js'
import { derivationsOf, readPsbt, viewInputs, type Derivation, type InputView } from '../btc/psbt-inspect.js'
import { BTC_SWAP_REFUND, finishRefund, inspectSwapRefund, parseSwapRefundPath, payeeIsKey, readRefundPayee, refundDigest } from '../btc/swap-refund.js'
import type { InspectedRefund } from '../btc/swap-refund.js'
import type { SignRequest } from '../account.js'

export const BTC_PSBT = 'btc-psbt'
export const BTC_BIP322 = 'btc-bip322'
export const BTC_BIP137 = 'btc-bip137'
export { BTC_SWAP_REFUND }
export const BTC_PAYLOAD_TYPES: readonly string[] = [BTC_PSBT, BTC_BIP322, BTC_BIP137, BTC_SWAP_REFUND]

export { ECDSA_SCHEME, SCHNORR_SCHEME }

/** The keys the signing side holds: its seed's master fingerprint and a way to a private key the handler zeroes afterwards. */
export interface BtcSigner {
  readonly fingerprint: number
  /** The private key at `path` (32 bytes), or null. */
  readonly privateKeyAt: (path: string) => Uint8Array | null
  /** 32 bytes of randomness for a Schnorr signature; drawn afresh when absent. */
  readonly auxRand?: Uint8Array
}

export type BtcSignRefusal = 'unsupported' | 'unreadable' | 'unproven' | 'sighash' | 'nothing-to-sign' | 'path' | 'payee' | 'failed'
export type BtcSignResult = { readonly ok: true, readonly signature: Uint8Array } | { readonly ok: false, readonly reason: BtcSignRefusal }

const refuse = (reason: BtcSignRefusal): BtcSignResult => ({ ok: false, reason })
const SCHEMES: ReadonlySet<string> = new Set([ECDSA_SCHEME, SCHNORR_SCHEME])

/** The fingerprint BIP-32 gives a key: the first four bytes of the hash160 of its public key, read big-endian. */
export function fingerprintOf (masterPublicKey: Uint8Array): number {
  return new DataView(hash160(masterPublicKey).buffer).getUint32(0)
}

function signMessage (request: SignRequest, signer: BtcSigner): BtcSignResult {
  const frame = readMessagePayload(request.payload)
  const decoded = frame === null ? null : decodeAddress(frame.address)
  const kind = decoded === null ? null : scriptKind(decoded.script)
  if (frame === null || decoded === null || (kind !== 'p2wpkh' && kind !== 'p2tr')) return refuse('unreadable')
  const parts = parseBtcPath(request.path)
  if (parts === null || KIND_OF_PURPOSE[parts.purpose] !== kind || !SCHEMES.has(request.scheme) || parts.coin !== coinOf(decoded.network)) return refuse('path')
  const key = signer.privateKeyAt(request.path)
  if (key === null) return refuse('path')
  try {
    const script = scriptOfKey(compressedPublicKey(key), kind)
    if (script === null || hex.encode(script) !== hex.encode(decoded.script)) return refuse('path')
    const signature = signSimple(frame.message, key, script)
    return signature === null ? refuse('failed') : { ok: true, signature }
  } finally {
    key.fill(0)
  }
}

/** A BIP-137 message for the address of the key at the path (BIP-44 P2PKH, BIP-49 P2SH-P2WPKH or BIP-84 P2WPKH); Taproot is `unsupported`. */
function signMessageBip137 (request: SignRequest, signer: BtcSigner): BtcSignResult {
  const read = readMessageRequest(request)
  if (!read.ok) return refuse(read.reason)
  const key = signer.privateKeyAt(request.path)
  if (key === null) return refuse('path')
  try {
    if (!keyPaysTo(compressedPublicKey(key), read.kind, read.script)) return refuse('path')
    return { ok: true, signature: messageSignature(read.kind, signEcdsa(messageDigest(read.message), key)) }
  } catch {
    return refuse('failed')
  } finally {
    key.fill(0)
  }
}

interface OwnInput {
  readonly index: number
  readonly kind: 'p2wpkh' | 'p2tr'
  readonly key: Uint8Array
  readonly internalKey: Uint8Array
}

function sighashAllowed (kind: 'p2wpkh' | 'p2tr', type: number | undefined): boolean {
  return type === undefined || (kind === 'p2wpkh' ? type === SigHash.ALL : type === SigHash.DEFAULT || type === SigHash.ALL)
}

/**
 * Whether `entry` names a key of this seed that controls the input: its fingerprint is this seed's or zero (a filter),
 * its path is the receive or change key of the request's own index (the two scripts the sheet counts as the person's) or
 * the receive key of an index the request names in `refunds`, and the key derived at that path is the key the entry names
 * and pays to the input's own script. Returns the private key to sign with, or null.
 */
function ownKey (entry: Derivation, view: InputView, kind: 'p2wpkh' | 'p2tr', request: BtcPath, refunds: ReadonlySet<number>, signer: BtcSigner): Uint8Array | null {
  if (entry.fingerprint !== 0 && entry.fingerprint !== signer.fingerprint) return null
  const parts = parseBtcPath(entry.path)
  if (parts === null || !sameAccount(parts, request) || view.script === null) return null
  if (parts.index !== request.index && !(parts.chain === 0 && refunds.has(parts.index))) return null
  const key = signer.privateKeyAt(btcPath(parts))
  if (key === null) return null
  const publicKey = compressedPublicKey(key)
  const named = kind === 'p2wpkh' ? hex.encode(publicKey) === hex.encode(entry.publicKey) : hex.encode(xOnlyOf(publicKey) ?? new Uint8Array()) === hex.encode(entry.publicKey)
  const script = scriptOfKey(publicKey, kind)
  if (named && script !== null && hex.encode(script) === hex.encode(view.script)) return key
  key.fill(0)
  return null
}

function signPsbt (request: SignRequest, signer: BtcSigner): BtcSignResult {
  const tx = readPsbt(request.payload)
  const requested = parseBtcPath(request.path)
  const named = readOwnIndexes(request.ownIndexes)
  if (requested === null || !SCHEMES.has(request.scheme) || named === null) return refuse('path')
  const refunds = new Set(named)
  const kind = KIND_OF_PURPOSE[requested.purpose]
  if (tx === null) return refuse('unreadable')
  // A script-path spend is the swap refund's alone: the keys of the Account's addresses sign by the key path, whatever leaf a PSBT carries.
  if (Array.from({ length: tx.inputsLength }, (_, index) => tx.getInput(index)).some((input) => input.tapLeafScript !== undefined && input.tapLeafScript.length > 0)) return refuse('unsupported')
  const views = viewInputs(tx)
  if (views.some((view) => view.contradictory)) return refuse('unproven')
  // A taproot signature commits to the amount and script of every input, so each must be there to be committed to.
  if (kind === 'p2tr' && views.some((view) => view.script === null)) return refuse('unproven')

  const own: OwnInput[] = []
  const zeroAll = (): void => { for (const item of own) item.key.fill(0) }
  try {
    for (const view of views) {
      if (view.kind !== kind) continue
      const input = tx.getInput(view.index)
      const origins = derivationsOf(input)
      for (const entry of kind === 'p2wpkh' ? origins.ecdsa : origins.taproot) {
        const key = ownKey(entry, view, kind, requested, refunds, signer)
        if (key === null) continue
        if (!sighashAllowed(kind, view.sighashType)) { key.fill(0); zeroAll(); return refuse('sighash') }
        if (view.proof !== 'previous-transaction' && !(kind === 'p2tr' && view.proof === 'taproot-commitment')) { key.fill(0); zeroAll(); return refuse('unproven') }
        own.push({ index: view.index, kind, key, internalKey: xOnlyOf(compressedPublicKey(key)) ?? new Uint8Array() })
        break
      }
    }
    if (own.length === 0) return refuse('nothing-to-sign')
    for (const item of own) {
      if (item.kind === 'p2tr') {
        const present = tx.getInput(item.index)
        if (present.tapMerkleRoot !== undefined && present.tapMerkleRoot.length > 0) return refuse('failed')
        if (present.tapInternalKey !== undefined && hex.encode(present.tapInternalKey) !== hex.encode(item.internalKey)) return refuse('failed')
        if (present.tapInternalKey === undefined) tx.updateInput(item.index, { tapInternalKey: item.internalKey })
      }
      if (!tx.signIdx(item.key, item.index, item.kind === 'p2wpkh' ? [SigHash.ALL] : [SigHash.DEFAULT, SigHash.ALL], signer.auxRand)) return refuse('failed')
      try { tx.finalizeIdx(item.index) } catch { /* left as a partial signature, for a cosigner or a later pass */ }
    }
    return { ok: true, signature: tx.toPSBT(0) }
  } catch {
    return refuse('failed')
  } finally {
    zeroAll()
  }
}

/**
 * Whether the one output of the refund pays an address of this seed: the key origin it names is a BIP-84 or BIP-86 path of the refund key's
 * coin, and the key this signer derives there is the key it names and the one its script pays to. Nothing the payload says about whose
 * address it is counts for more than that derivation.
 */
function payeeIsOwn (read: InspectedRefund, coin: 0 | 1, signer: BtcSigner): boolean {
  const payee = readRefundPayee(read, coin)
  if (payee === null || (payee.fingerprint !== 0 && payee.fingerprint !== signer.fingerprint)) return false
  const key = signer.privateKeyAt(payee.path)
  if (key === null) return false
  try {
    return payeeIsKey(payee, compressedPublicKey(key), read.payScript)
  } finally {
    key.fill(0)
  }
}

/**
 * The refund of a swap: the key is the one at a swap-refund path and signs the leaf that names it, in a PSBT of one input and one output,
 * and nothing else. The output must pay an address of this seed, proved here by derivation and never taken from the Crypto's word.
 */
function signRefund (request: SignRequest, signer: BtcSigner): BtcSignResult {
  const refundPath = parseSwapRefundPath(request.path)
  if (!SCHEMES.has(request.scheme) || refundPath === null) return refuse('path')
  const key = signer.privateKeyAt(request.path)
  if (key === null) return refuse('path')
  try {
    const read = inspectSwapRefund(request.payload, compressedPublicKey(key))
    if (!read.ok) return refuse(read.reason === 'unreadable' ? 'unreadable' : 'failed')
    if (!payeeIsOwn(read, refundPath.coin, signer)) return refuse('payee')
    return { ok: true, signature: finishRefund(read, signSchnorr(refundDigest(read), key, signer.auxRand)) }
  } finally {
    key.fill(0)
  }
}

/** Signs a Bitcoin payload with the signer's keys; the Account has already checked that `request.path` is one it serves. */
export function signBtcPayload (request: SignRequest, signer: BtcSigner): BtcSignResult {
  switch (request.payloadType) {
    case BTC_PSBT: return signPsbt(request, signer)
    case BTC_BIP322: return signMessage(request, signer)
    case BTC_BIP137: return signMessageBip137(request, signer)
    case BTC_SWAP_REFUND: return signRefund(request, signer)
    default: return refuse('unsupported')
  }
}
