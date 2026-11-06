// The swap a kept record stands for, rebuilt from the four things the browser itself held when the record was written: the payment hash of
// the invoice, the refund key, the key Boltz named and the timeout height. The tree, the keys' aggregate, the output and the address that
// the record also holds are compared with that rebuilding, so a record that was changed on disk, or written wrong, builds nothing: no
// coins are locked to it and no refund is signed from it.

import { hex } from '@scure/base'
import { decodeAddress, encodeAddress, scriptKind } from '../../wallet/btc/btc-address.js'
import { KIND_OF_PURPOSE, parseBtcPath } from '../../wallet/btc/btc-paths.js'
import type { RefundTree } from '../../wallet/btc/swap-refund.js'
import type { BoltzNetwork, BoltzSwapRecord } from './boltz.js'
import { claimLeafScript, refundLeafScript, swapOutput } from './boltz-tree.js'

export interface RebuiltSwap {
  /** What a refund is built from. */
  readonly tree: RefundTree
  /** The 32-byte key of the output the lockup pays to. */
  readonly outputKey: Uint8Array
  /** The script of that output. */
  readonly outputScript: Uint8Array
  readonly claimLeaf: Uint8Array
  readonly refundLeaf: Uint8Array
  readonly paymentHash: Uint8Array
}

/** The swap of `record`, or null when anything the record holds is not what the rebuilding gives. */
export function rebuildSwap (record: BoltzSwapRecord): RebuiltSwap | null {
  try {
    const paymentHash = hex.decode(record.paymentHash)
    const claimPublicKey = hex.decode(record.claimPublicKey)
    const refundPublicKey = hex.decode(record.refundPublicKey)
    const claimLeaf = claimLeafScript(paymentHash, claimPublicKey)
    const refundLeaf = refundLeafScript(refundPublicKey, record.timeoutBlockHeight)
    const output = swapOutput(claimPublicKey, refundPublicKey, claimLeaf, refundLeaf)
    const outputScript = Uint8Array.from([0x51, 0x20, ...output.outputKey])
    const same = hex.encode(claimLeaf) === record.claimLeaf && hex.encode(refundLeaf) === record.refundLeaf && hex.encode(output.internalKey) === record.internalKey &&
      hex.encode(output.merkleRoot) === record.merkleRoot && hex.encode(output.outputKey) === record.outputKey && encodeAddress(outputScript, record.network) === record.address
    if (!same) return null
    return { tree: { refundPublicKey, timeoutBlockHeight: record.timeoutBlockHeight, internalKey: output.internalKey, claimLeaf }, outputKey: output.outputKey, outputScript, claimLeaf, refundLeaf, paymentHash }
  } catch {
    return null
  }
}

/**
 * Whether `address` and `path` are a pair a refund can be paid to on `network`: a native segwit or taproot address of that network, and a
 * BIP-84 or BIP-86 path of its coin type whose purpose is the address's kind. Only the shape: that the Account derives that address at that
 * path is what the wallet and the signer prove when the refund is signed.
 */
export function refundAddressFits (address: string, path: string, network: BoltzNetwork): boolean {
  const decoded = decodeAddress(address)
  const parts = parseBtcPath(path)
  return decoded !== null && parts !== null && !decoded.legacy && decoded.network === network && parts.coin === (network === 'mainnet' ? 0 : 1) && scriptKind(decoded.script) === KIND_OF_PURPOSE[parts.purpose]
}
