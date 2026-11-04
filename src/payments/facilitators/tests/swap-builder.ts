import { secp256k1 } from '@noble/curves/secp256k1'
import { sha256 } from '@noble/hashes/sha2.js'
import { hex } from '@scure/base'
import { encodeAddress } from '../../../wallet/btc/btc-address.js'
import type { SubmarineSwap } from '../../clients/boltz.js'
import type { BoltzSwapRecord } from '../boltz.js'
import { claimLeafScript, refundLeafScript, swapOutput, verifySwap } from '../boltz-tree.js'

/** A key of the curve from a byte repeated, for a test that needs a key and no secret. */
export const keyOf = (byte: number): Uint8Array => secp256k1.getPublicKey(new Uint8Array(32).fill(byte), true)

export const BOLTZ_KEY = keyOf(3)

export interface HonestSwap {
  readonly paymentHash: Uint8Array
  readonly refundPublicKey: Uint8Array
  readonly timeoutBlockHeight: number
  readonly expectedAmount: number
  readonly claimPublicKey?: Uint8Array
  readonly network?: 'mainnet' | 'regtest'
  readonly id?: string
}

/** The swap Boltz makes when it is honest, built the way the service builds it. */
export function honestSwap (options: HonestSwap): SubmarineSwap {
  const claimPublicKey = options.claimPublicKey ?? BOLTZ_KEY
  const claimLeaf = claimLeafScript(options.paymentHash, claimPublicKey)
  const refundLeaf = refundLeafScript(options.refundPublicKey, options.timeoutBlockHeight)
  const output = swapOutput(claimPublicKey, options.refundPublicKey, claimLeaf, refundLeaf)
  const address = encodeAddress(new Uint8Array([0x51, 0x20, ...output.outputKey]), options.network ?? 'mainnet') ?? ''
  const coins = (options.expectedAmount / 100_000_000).toFixed(8).replace(/0+$/, '')
  return {
    id: options.id ?? 'Ab12Cd34Ef',
    bip21: `bitcoin:${address}?amount=${coins}&label=Send%20to%20BTC%20lightning`,
    address,
    swapTree: { claimLeaf: { version: 192, output: hex.encode(claimLeaf) }, refundLeaf: { version: 192, output: hex.encode(refundLeaf) } },
    claimPublicKey: hex.encode(claimPublicKey),
    timeoutBlockHeight: options.timeoutBlockHeight,
    expectedAmount: options.expectedAmount
  }
}

/** The preimage of the invoice the kept records are for, and its hash. */
export const PREIMAGE = new Uint8Array(32).fill(0x21)
export const HASH = sha256(PREIMAGE)
export const REFUND_KEY = keyOf(9)

/** The record the facilitator keeps for an honest swap. */
export function recordOf (over: Partial<BoltzSwapRecord> = {}, network: 'mainnet' | 'regtest' = 'mainnet', timeoutBlockHeight = 870_144): BoltzSwapRecord {
  const swap = honestSwap({ paymentHash: HASH, refundPublicKey: REFUND_KEY, timeoutBlockHeight, expectedAmount: 100_562, network })
  const verified = verifySwap(swap, { paymentHash: HASH, refundPublicKey: REFUND_KEY, network })
  return {
    id: swap.id,
    network,
    createdAt: 1_800_000_000_000,
    invoice: `lnbc1${'q'.repeat(30)}`,
    paymentHash: hex.encode(HASH),
    invoiceSats: 100_000,
    refundIndex: 4,
    refundPublicKey: hex.encode(REFUND_KEY),
    claimPublicKey: hex.encode(BOLTZ_KEY),
    timeoutBlockHeight: swap.timeoutBlockHeight,
    expectedAmount: swap.expectedAmount,
    address: verified.address,
    internalKey: hex.encode(verified.internalKey),
    merkleRoot: hex.encode(verified.merkleRoot),
    outputKey: hex.encode(verified.outputKey),
    claimLeaf: hex.encode(verified.claimLeaf),
    refundLeaf: hex.encode(verified.refundLeaf),
    ...over
  }
}

