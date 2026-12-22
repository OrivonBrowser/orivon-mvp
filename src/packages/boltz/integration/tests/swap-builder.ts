import { secp256k1 } from '@noble/curves/secp256k1'
import { sha256 } from '@noble/hashes/sha2.js'
import { hex } from '@scure/base'
import { encodeAddress } from '../../../../wallet/btc/btc-address.js'
import type { SubmarineSwap } from '../client.js'
import { writeKeep } from '../keep.js'
import { claimLeafScript, refundLeafScript, swapOutput } from '../lock-tree.js'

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

/** The preimage of the invoice the kept swaps are for, and its hash. */
export const PREIMAGE = new Uint8Array(32).fill(0x21)
export const HASH = sha256(PREIMAGE)
export const REFUND_KEY = keyOf(9)

/** The note a leg keeps of an honest swap of 100,562 satoshis for an invoice of 100,000, with the refund key of `REFUND_KEY`. */
export function keepOf (height = 900_144, network: 'mainnet' | 'regtest' = 'mainnet'): string {
  const swap = honestSwap({ paymentHash: HASH, refundPublicKey: REFUND_KEY, timeoutBlockHeight: height, expectedAmount: 100_562, network })
  return writeKeep({ net: network, id: swap.id, hash: hex.encode(HASH), claim: swap.claimPublicKey, refund: hex.encode(REFUND_KEY), height, lock: 100_562, sats: 100_000, address: swap.address })
}
