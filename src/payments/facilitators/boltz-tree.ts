// What the person checks of a swap Boltz made, from nothing but what the browser knows itself: the payment hash it read from the
// invoice, the key it will refund with, the key and the timeout Boltz named. Both scripts of the tree are rebuilt and compared
// byte for byte, and the address is computed as a Taproot output whose internal key is the MuSig2 aggregate of Boltz's key and the
// person's, in that order, tweaked by the tree. An address whose internal key Boltz held alone would let it spend by key path
// without paying; one that matches this computation cannot be spent that way, whatever Boltz says it is.

import { hex } from '@scure/base'
import { secp256k1 } from '@noble/curves/secp256k1'
import { ripemd160 } from '@noble/hashes/ripemd160.js'
import { Script } from '@scure/btc-signer'
import { keyAggExport, keyAggregate } from '@scure/btc-signer/musig2.js'
import { TAP_LEAF_VERSION, tapLeafHash } from '@scure/btc-signer/payment.js'
import { compareBytes, tagSchnorr, taprootTweakPubkey } from '@scure/btc-signer/utils.js'
import type { SubmarineSwap } from '../clients/boltz.js'
import { encodeAddress } from '../../wallet/btc/btc-address.js'
import type { BtcNetwork } from '../../wallet/btc/btc-address.js'

export type SwapRefusal = 'claim-key' | 'refund-key' | 'claim-leaf' | 'refund-leaf' | 'address' | 'link'

export class SwapRefused extends Error {
  override readonly name = 'SwapRefused'
  constructor(readonly reason: SwapRefusal, message: string) { super(message) }
}

/** What the browser holds before it asks Boltz for a swap. */
export interface SwapInputs {
  /** The payment hash of the invoice, from the browser's own reading of it. */
  readonly paymentHash: Uint8Array
  /** The 33-byte key the refund will be signed with, which the browser sent. */
  readonly refundPublicKey: Uint8Array
  readonly network: Extract<BtcNetwork, 'mainnet' | 'regtest'>
}

export interface VerifiedSwap {
  /** The aggregate of Boltz's key and the refund key, 32 bytes: the internal key of the output. */
  readonly internalKey: Uint8Array
  readonly merkleRoot: Uint8Array
  readonly outputKey: Uint8Array
  readonly claimLeaf: Uint8Array
  readonly refundLeaf: Uint8Array
  readonly address: string
}

/** Whether `key` is 33 bytes that name a point of the curve. */
function isPublicKey(key: Uint8Array): boolean {
  try {
    return key.length === 33 && secp256k1.ProjectivePoint.fromHex(key).toRawBytes(true).every((byte, i) => byte === key[i])
  } catch {
    return false
  }
}

function keyOf(text: string, reason: SwapRefusal): Uint8Array {
  let key: Uint8Array | undefined
  try { key = hex.decode(text) } catch { key = undefined }
  if (key === undefined || !isPublicKey(key)) throw new SwapRefused(reason, 'not a compressed public key')
  return key
}

/** The leaf Boltz spends with the preimage: the hash of the invoice and Boltz's key. */
export function claimLeafScript(paymentHash: Uint8Array, claimPublicKey: Uint8Array): Uint8Array {
  return Script.encode(['HASH160', ripemd160(paymentHash), 'EQUALVERIFY', claimPublicKey.subarray(1), 'CHECKSIG'])
}

/** The leaf the person spends alone, from `timeoutBlockHeight` on. */
export function refundLeafScript(refundPublicKey: Uint8Array, timeoutBlockHeight: number): Uint8Array {
  return Script.encode([refundPublicKey.subarray(1), 'CHECKSIGVERIFY', timeoutBlockHeight, 'CHECKLOCKTIMEVERIFY'])
}

/** The Taproot output of a swap: Boltz's key first, the person's second, as the service orders them, tweaked by the tree of the two leaves. */
export function swapOutput(claimPublicKey: Uint8Array, refundPublicKey: Uint8Array, claimLeaf: Uint8Array, refundLeaf: Uint8Array): Pick<VerifiedSwap, 'internalKey' | 'merkleRoot' | 'outputKey'> {
  let internalKey: Uint8Array
  try {
    internalKey = keyAggExport(keyAggregate([claimPublicKey, refundPublicKey]))
  } catch {
    throw new SwapRefused('address', 'the keys do not aggregate')
  }
  const [low, high] = [tapLeafHash(claimLeaf, TAP_LEAF_VERSION), tapLeafHash(refundLeaf, TAP_LEAF_VERSION)].sort(compareBytes) as [Uint8Array, Uint8Array]
  const merkleRoot = tagSchnorr('TapBranch', low, high)
  return { internalKey, merkleRoot, outputKey: taprootTweakPubkey(internalKey, merkleRoot)[0] }
}

const sameBytes = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((byte, i) => byte === b[i])

/** The satoshis of a BIP-21 amount (a decimal in bitcoin, at most eight places), or null when it is not one. */
export function satsOfBitcoin(amount: string | null): number | null {
  const match = amount === null ? null : /^(\d{1,8})(?:\.(\d{1,8}))?$/.exec(amount)
  return match === null ? null : Number(match[1]) * 100_000_000 + Number((match[2] ?? '').padEnd(8, '0'))
}

function checkLink(swap: SubmarineSwap, address: string): void {
  const [target, query = ''] = swap.bip21.split('?', 2) as [string, string | undefined]
  if (target.slice('bitcoin:'.length).toLowerCase() !== address) throw new SwapRefused('link', 'the payment link names another address')
  if (satsOfBitcoin(new URLSearchParams(query).get('amount')) !== swap.expectedAmount) throw new SwapRefused('link', 'the payment link names another amount')
}

/**
 * Rebuilds the swap from the browser's own inputs and refuses it unless the tree and the address are exactly what the rebuilding
 * gives. The amount and the timeout are bounded by the caller, which knows the fees it priced and the height of the chain.
 */
export function verifySwap(swap: SubmarineSwap, ours: SwapInputs): VerifiedSwap {
  const claimPublicKey = keyOf(swap.claimPublicKey, 'claim-key')
  if (!isPublicKey(ours.refundPublicKey)) throw new SwapRefused('refund-key', 'not a compressed public key')
  if (sameBytes(claimPublicKey, ours.refundPublicKey)) throw new SwapRefused('claim-key', 'the service named the refund key as its own')
  const claimLeaf = claimLeafScript(ours.paymentHash, claimPublicKey)
  const refundLeaf = refundLeafScript(ours.refundPublicKey, swap.timeoutBlockHeight)
  if (swap.swapTree.claimLeaf.version !== TAP_LEAF_VERSION || !sameBytes(hex.decode(swap.swapTree.claimLeaf.output), claimLeaf)) throw new SwapRefused('claim-leaf', 'the claim script is not the one for this invoice and this key')
  if (swap.swapTree.refundLeaf.version !== TAP_LEAF_VERSION || !sameBytes(hex.decode(swap.swapTree.refundLeaf.output), refundLeaf)) throw new SwapRefused('refund-leaf', 'the refund script is not the one for this key and this timeout')
  const output = swapOutput(claimPublicKey, ours.refundPublicKey, claimLeaf, refundLeaf)
  const address = encodeAddress(new Uint8Array([0x51, 0x20, ...output.outputKey]), ours.network)
  if (address === null || swap.address !== address) throw new SwapRefused('address', 'the address is not the output of this tree and these keys')
  checkLink(swap, address)
  return { ...output, claimLeaf, refundLeaf, address }
}
