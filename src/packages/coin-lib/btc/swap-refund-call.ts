// The refund of a swap's lockup, as the wallet asks for it and finishes it: the browser's own work for the payments it runs, which no Crypto does. The key is the one at the swap-refund
// path of `index`, read from the Account, and the PSBT must be the refund of a lockup that key's leaf names, so the request is made at a path other than the address the call was made
// for, which no request a Crypto answers may be. It pays the address at `payeePath` (a BIP-84 or BIP-86 path of this network), or with none the address this call was made for; the
// key of that address is derived, checked to pay the output, and its path written into the output for the signer, which proves it again from the seed.
import { hex } from '@scure/base'
import { schnorr } from '@noble/curves/secp256k1'
import type { CryptoOperation, CryptoRefusal, FinishResult, PlainValue, PrepareResult, SigningSource } from '../../../wallet/crypto.js'
import { BTC_SWAP_REFUND } from '../sign-payloads/btc.js'
import { decodeAddress, scriptOfKey } from './btc-address.js'
import { contextFor, networkOfSource } from './btc-code.js'
import type { BtcNetwork } from './btc-address.js'
import { swapRefundPath } from './btc-format.js'
import { btcPath, coinOf, ECDSA_SCHEME, KIND_OF_PURPOSE, parseBtcPath, schemeOfPurpose } from './btc-paths.js'
import { derivationsOf, MAX_PSBT_BYTES, readPsbt } from './psbt-inspect.js'
import { finishRefund, inspectSwapRefund, refundDigest, withRefundPayee } from './swap-refund.js'

const MAX_REFUND_INDEX = 0x7fffffff

export interface SwapRefundDeps {
  /** The compressed public key the Account holds at `path`, asked with `scheme`; null when it will not say. */
  readonly publicKey: (scheme: string, path: string) => Promise<Uint8Array | null>
}

/** The two steps of a refund the wallet makes itself. */
export interface SwapRefundCrypto {
  readonly prepare: (operation: CryptoOperation, from: SigningSource) => Promise<PrepareResult>
  readonly finish: (operation: CryptoOperation, carry: PlainValue | undefined, signature: Uint8Array) => Promise<FinishResult>
}

const refuse = (reason: CryptoRefusal): { readonly ok: false, readonly reason: CryptoRefusal } => ({ ok: false, reason })
const isRecord = (value: unknown): value is { readonly [key: string]: PlainValue } => typeof value === 'object' && value !== null && !Array.isArray(value) && !(value instanceof Uint8Array)

/** Whether `signature` is the Schnorr signature of the refund digest by the leaf's key: the one thing of the answer that is used. */
function refundSignatureHolds (signature: Uint8Array, digest: Uint8Array, refundKey: Uint8Array): boolean {
  try {
    return signature.length === 64 && schnorr.verify(signature, digest, refundKey.subarray(1))
  } catch {
    return false
  }
}

/** The refund finished from the signature of the Account's answer, over the refund the wallet asked for: nothing else of the answer is kept. */
function finishSwapRefund (carry: PlainValue | undefined, answer: Uint8Array): FinishResult {
  if (!isRecord(carry) || !(carry.payload instanceof Uint8Array) || !(carry.refundKey instanceof Uint8Array)) return refuse('failed')
  const read = inspectSwapRefund(carry.payload, carry.refundKey)
  const answered = readPsbt(answer)
  const signature = answered?.getInput(0).finalScriptWitness?.[0]
  if (!read.ok || signature === undefined || !refundSignatureHolds(signature, refundDigest(read), carry.refundKey)) return refuse('failed')
  const psbt = finishRefund(read, signature)
  let txHex: string | null = null
  try {
    txHex = hex.encode(read.tx.extract())
  } catch { /* the refund is final once its witness is written; a library refusal leaves the PSBT for the caller */ }
  return { ok: true, result: { psbt, txHex } }
}

export function createSwapRefundCrypto (deps: SwapRefundDeps): SwapRefundCrypto {
  const prepareRefund = async (args: readonly PlainValue[], from: SigningSource, network: BtcNetwork): Promise<PrepareResult> => {
    const [psbt, index, payeePath] = args
    const given = decodeAddress(from.address)
    if (args.length < 2 || args.length > 3 || !(psbt instanceof Uint8Array) || psbt.length > MAX_PSBT_BYTES) return refuse('bad-arguments')
    if (typeof index !== 'number' || !Number.isSafeInteger(index) || index < 0 || index > MAX_REFUND_INDEX || given === null) return refuse('bad-arguments')
    if (payeePath !== undefined && typeof payeePath !== 'string') return refuse('bad-arguments')
    const path = swapRefundPath(network, index)
    const key = await deps.publicKey(ECDSA_SCHEME, path)
    if (key === null) return refuse('failed')
    const read = inspectSwapRefund(psbt, key)
    if (!read.ok) return refuse('bad-arguments')
    const named = derivationsOf(read.tx.getOutput(0))
    const parts = parseBtcPath(payeePath ?? from.path)
    if (named.ecdsa.length + named.taproot.length > 0 || parts === null || parts.coin !== coinOf(network)) return refuse('bad-arguments')
    if (payeePath === undefined && hex.encode(read.payScript) !== hex.encode(given.script)) return refuse('bad-arguments')
    const payeeKey = await deps.publicKey(schemeOfPurpose(parts.purpose), btcPath(parts))
    if (payeeKey === null) return refuse('failed')
    const script = scriptOfKey(payeeKey, KIND_OF_PURPOSE[parts.purpose])
    if (script === null || hex.encode(script) !== hex.encode(read.payScript)) return refuse('bad-arguments')
    const payload = withRefundPayee(read, parts, payeeKey)
    return { ok: true, request: { scheme: ECDSA_SCHEME, path, payloadType: BTC_SWAP_REFUND, payload, context: contextFor(network) }, carry: { payload, refundKey: key } }
  }

  return {
    async prepare (operation, from) {
      const network = networkOfSource(from)
      if (network === null) return refuse('bad-arguments')
      return operation.name === 'signLeafSpend' ? await prepareRefund(operation.args, from, network) : refuse('unsupported-operation')
    },
    async finish (operation, carry, signature) {
      if (!(signature instanceof Uint8Array) || signature.length === 0) return refuse('failed')
      return operation.name === 'signLeafSpend' ? finishSwapRefund(carry, signature) : refuse('unsupported-operation')
    }
  }
}
