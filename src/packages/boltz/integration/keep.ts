// What a leg keeps of its swap: the text the browser stores beside the leg, before anything is signed, and hands back at every later call. A refund is built from it
// alone, so it holds everything the lock is made of and nothing that could move coins: public keys, the payment hash, the height, the amounts and the address.
// The text starts with a version, and a version once written is read for ever.
import { hex } from '@scure/base'
import { encodeAddress } from '../../../wallet/btc/btc-address.js'
import { claimLeafScript, refundLeafScript, swapOutput } from './lock-tree.js'
import type { RefundTree } from './refund.js'

export type LockNetwork = 'mainnet' | 'regtest'

export interface Keep {
  readonly net: LockNetwork
  /** The service's id of the swap. */
  readonly id: string
  /** The payment hash of the invoice, 64 hex digits. */
  readonly hash: string
  /** The service's 33-byte key and the leg's, hex. */
  readonly claim: string
  readonly refund: string
  /** The block from which the coins can be taken back. */
  readonly height: number
  /** The satoshis locked, and the satoshis of the invoice they pay. */
  readonly lock: number
  readonly sats: number
  readonly address: string
}

/** A kept swap and the scripts rebuilt from it. */
export interface Lock extends Keep {
  readonly paymentHash: Uint8Array
  readonly claimLeaf: Uint8Array
  readonly refundLeaf: Uint8Array
  readonly outputKey: Uint8Array
  readonly outputScript: Uint8Array
  readonly merkleRoot: Uint8Array
  readonly tree: RefundTree
}

const VERSION = 1
const KEYS = ['v', 'net', 'id', 'hash', 'claim', 'refund', 'height', 'lock', 'sats', 'address'] as const
const SWAP_ID = /^[A-Za-z0-9]{6,32}$/
const HASH = /^[0-9a-f]{64}$/
const KEY = /^0[23][0-9a-f]{64}$/
const whole = (value: unknown, min: number, max: number): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max

export function writeKeep (keep: Keep): string {
  const { net, id, hash, claim, refund, height, lock, sats, address } = keep
  return JSON.stringify({ v: VERSION, net, id, hash, claim, refund, height, lock, sats, address })
}

/** The lock a kept text stands for, or null when it is not one this version wrote, or when its address is not the output of its keys, hash and height. */
export function readKeep (text: unknown): Lock | null {
  if (typeof text !== 'string' || text.length > 2048) return null
  try {
    const value = JSON.parse(text) as Record<string, unknown>
    if (typeof value !== 'object' || value === null || value['v'] !== VERSION || Object.keys(value).length !== KEYS.length || !KEYS.every((key) => key in value)) return null
    const { net, id, hash, claim, refund, height, lock, sats, address } = value
    if ((net !== 'mainnet' && net !== 'regtest') || typeof id !== 'string' || !SWAP_ID.test(id) || typeof hash !== 'string' || !HASH.test(hash)) return null
    if (typeof claim !== 'string' || !KEY.test(claim) || typeof refund !== 'string' || !KEY.test(refund) || claim === refund) return null
    if (!whole(height, 1, 499_999_999) || !whole(lock, 1, Number.MAX_SAFE_INTEGER) || !whole(sats, 1, Number.MAX_SAFE_INTEGER) || typeof address !== 'string') return null
    const paymentHash = hex.decode(hash)
    const claimPublicKey = hex.decode(claim)
    const refundPublicKey = hex.decode(refund)
    const claimLeaf = claimLeafScript(paymentHash, claimPublicKey)
    const refundLeaf = refundLeafScript(refundPublicKey, height)
    const output = swapOutput(claimPublicKey, refundPublicKey, claimLeaf, refundLeaf)
    const outputScript = Uint8Array.from([0x51, 0x20, ...output.outputKey])
    if (encodeAddress(outputScript, net) !== address) return null
    return { net, id, hash, claim, refund, height, lock, sats, address, paymentHash, claimLeaf, refundLeaf, outputKey: output.outputKey, outputScript, merkleRoot: output.merkleRoot, tree: { refundPublicKey, timeoutBlockHeight: height, internalKey: output.internalKey, claimLeaf } }
  } catch {
    return null
  }
}
