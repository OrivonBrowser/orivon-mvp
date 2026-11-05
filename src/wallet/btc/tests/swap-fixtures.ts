// A swap's tree and lockup for the tests of the refund: the person's refund key from the published test phrase, a service key, and
// the output the two leaves commit to.
import { secp256k1 } from '@noble/curves/secp256k1'
import { Script, Transaction } from '@scure/btc-signer'
import { keyAggExport, keyAggregate } from '@scure/btc-signer/musig2.js'
import { compressedPublicKey } from '../../keys/secp256k1.js'
import { xOnlyOf } from '../btc-address.js'
import { pathSegments } from '../psbt-inspect.js'
import { swapRefundPath } from '../btc-address-lists.js'
import { buildSwapRefund, refundOutput } from '../swap-refund.js'
import type { Lockup, RefundTree } from '../swap-refund.js'
import { privateKeyAt, publicKeyAt } from './psbt-fixtures.js'

export const HEIGHT = 870_123
export const SERVICE_KEY = secp256k1.getPublicKey(new Uint8Array(32).fill(3), true)
export const CLAIM_LEAF = Script.encode(['HASH160', new Uint8Array(20).fill(7), 'EQUALVERIFY', SERVICE_KEY.subarray(1), 'CHECKSIG'])
export const LOCKUP: Lockup = { txid: 'ab'.repeat(32), vout: 1, sats: 150_000n }

export interface SwapFixture {
  readonly index: number
  readonly refundKey: Uint8Array
  readonly refundPublic: Uint8Array
  readonly tree: RefundTree
  readonly outputKey: Uint8Array
  /** The refund PSBT paying `payScript`. */
  readonly refund: (payScript: Uint8Array, rate?: number) => Uint8Array
}

export function swapFixture (index: number, network: 'mainnet' | 'regtest' = 'mainnet'): SwapFixture {
  const refundKey = privateKeyAt(swapRefundPath(network, index))
  const refundPublic = compressedPublicKey(refundKey)
  const tree: RefundTree = { refundPublicKey: refundPublic, timeoutBlockHeight: HEIGHT, internalKey: keyAggExport(keyAggregate([SERVICE_KEY, refundPublic])), claimLeaf: CLAIM_LEAF }
  const { outputKey } = refundOutput(tree)
  return {
    index,
    refundKey,
    refundPublic,
    tree,
    outputKey,
    refund (payScript, rate = 12) {
      const built = buildSwapRefund(tree, outputKey, LOCKUP, payScript, rate)
      if (!built.ok) throw new Error(`not built: ${built.reason}`)
      return built.psbt
    }
  }
}

export interface Origin {
  readonly path: string
  readonly kind?: 'p2wpkh' | 'p2tr'
  readonly fingerprint?: number
  /** The key the entry names, when it should not be the one at `path`. */
  readonly named?: Uint8Array
}

/** `psbt` with its one output's key origin written as `origin` says, which is how a builder names the address a refund pays. */
export function withOrigin (psbt: Uint8Array, origin: Origin): Uint8Array {
  const tx = Transaction.fromPSBT(psbt, { allowUnknownInputs: true, allowUnknownOutputs: true, disableScriptCheck: true, allowUnknown: true })
  const key = origin.named ?? publicKeyAt(origin.path)
  const path = pathSegments(origin.path) ?? []
  const fingerprint = origin.fingerprint ?? 0
  if ((origin.kind ?? 'p2wpkh') === 'p2wpkh') tx.updateOutput(0, { bip32Derivation: [[key, { fingerprint, path }]] })
  else {
    const internal = xOnlyOf(key) ?? new Uint8Array()
    tx.updateOutput(0, { tapInternalKey: internal, tapBip32Derivation: [[internal, { hashes: [], der: { fingerprint, path } }]] })
  }
  return tx.toPSBT(0)
}
