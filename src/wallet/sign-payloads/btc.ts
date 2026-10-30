// Signing Bitcoin payloads: a PSBT (`btc-psbt`) and a BIP-322 message (`btc-bip322`). The Account calls this with the
// request it was asked for and the keys of its own seed; nothing here reads the Crypto's words about the payload.
import { hex } from '@scure/base'
import { SigHash } from '@scure/btc-signer'
import { compressedPublicKey } from '../keys/secp256k1.js'
import { decodeAddress, hash160, scriptKind, scriptOfKey, xOnlyOf } from '../btc/btc-address.js'
import { signSimple } from '../btc/bip322.js'
import { btcPath, coinOf, KIND_OF_PURPOSE, parseBtcPath, sameAccount, type BtcPath } from '../btc/btc-paths.js'
import { derivationsOf, readPsbt, viewInputs, type Derivation, type InputView } from '../btc/psbt-inspect.js'
import type { SignRequest } from '../account.js'

export const BTC_PSBT = 'btc-psbt'
export const BTC_BIP322 = 'btc-bip322'
export const BTC_PAYLOAD_TYPES: readonly string[] = [BTC_PSBT, BTC_BIP322]

export const ECDSA_SCHEME = 'secp256k1-ecdsa'
export const SCHNORR_SCHEME = 'secp256k1-schnorr'

/** The keys the signing side holds: its seed's master fingerprint and a way to a private key the handler zeroes afterwards. */
export interface BtcSigner {
  readonly fingerprint: number
  /** The private key at `path` (32 bytes), or null. */
  readonly privateKeyAt: (path: string) => Uint8Array | null
  /** 32 bytes of randomness for a Schnorr signature; drawn afresh when absent. */
  readonly auxRand?: Uint8Array
}

export type BtcSignRefusal = 'unsupported' | 'unreadable' | 'unproven' | 'sighash' | 'nothing-to-sign' | 'path' | 'failed'
export type BtcSignResult = { readonly ok: true, readonly signature: Uint8Array } | { readonly ok: false, readonly reason: BtcSignRefusal }

const MAX_MESSAGE_BYTES = 65_536
const NEWLINE = 0x0a
const refuse = (reason: BtcSignRefusal): BtcSignResult => ({ ok: false, reason })
const KIND_OF_SCHEME: Readonly<Record<string, 'p2wpkh' | 'p2tr'>> = { [ECDSA_SCHEME]: 'p2wpkh', [SCHNORR_SCHEME]: 'p2tr' }

/** The fingerprint BIP-32 gives a key: the first four bytes of the hash160 of its public key, read big-endian. */
export function fingerprintOf (masterPublicKey: Uint8Array): number {
  return new DataView(hash160(masterPublicKey).buffer).getUint32(0)
}

/**
 * The bytes of a BIP-322 request: the address the signature is for, a line feed, then the message. The decoder reads
 * the same frame, so the address the person confirms is the one signed for.
 */
export function messagePayload (address: string, message: Uint8Array): Uint8Array {
  const head = new TextEncoder().encode(address)
  const out = new Uint8Array(head.length + 1 + message.length)
  out.set(head)
  out[head.length] = NEWLINE
  out.set(message, head.length + 1)
  return out
}

export interface MessageFrame {
  readonly address: string
  readonly message: Uint8Array
}

/** The address and message of a BIP-322 payload, or null when the bytes are not that frame. */
export function readMessagePayload (payload: Uint8Array): MessageFrame | null {
  const split = payload.indexOf(NEWLINE)
  if (split < 1 || payload.length - split - 1 > MAX_MESSAGE_BYTES) return null
  try {
    return { address: new TextDecoder('utf-8', { fatal: true }).decode(payload.subarray(0, split)), message: payload.subarray(split + 1) }
  } catch {
    return null
  }
}

function signMessage (request: SignRequest, signer: BtcSigner): BtcSignResult {
  const frame = readMessagePayload(request.payload)
  const decoded = frame === null ? null : decodeAddress(frame.address)
  const kind = decoded === null ? null : scriptKind(decoded.script)
  if (frame === null || decoded === null || (kind !== 'p2wpkh' && kind !== 'p2tr')) return refuse('unreadable')
  const parts = parseBtcPath(request.path)
  if (parts === null || KIND_OF_PURPOSE[parts.purpose] !== kind || KIND_OF_SCHEME[request.scheme] !== kind || parts.coin !== coinOf(decoded.network)) return refuse('path')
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
 * its path is a Bitcoin path of the request's account, and the key derived at that path is the key the entry names and
 * pays to the input's own script. Returns the private key to sign with, or null.
 */
function ownKey (entry: Derivation, view: InputView, kind: 'p2wpkh' | 'p2tr', request: BtcPath, signer: BtcSigner): Uint8Array | null {
  if (entry.fingerprint !== 0 && entry.fingerprint !== signer.fingerprint) return null
  const parts = parseBtcPath(entry.path)
  if (parts === null || !sameAccount(parts, request) || view.script === null) return null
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
  const kind = KIND_OF_SCHEME[request.scheme]
  if (requested === null || kind === undefined || KIND_OF_PURPOSE[requested.purpose] !== kind) return refuse('path')
  if (tx === null) return refuse('unreadable')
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
        const key = ownKey(entry, view, kind, requested, signer)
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

/** Signs a Bitcoin payload with the signer's keys; the Account has already checked that `request.path` is one it serves. */
export function signBtcPayload (request: SignRequest, signer: BtcSigner): BtcSignResult {
  switch (request.payloadType) {
    case BTC_PSBT: return signPsbt(request, signer)
    case BTC_BIP322: return signMessage(request, signer)
    default: return refuse('unsupported')
  }
}
