// The result the Bitcoin Crypto builds from an Account's signature of a request `ask.ts` made: the signature is checked against what the carry holds and the keys the wallet pinned, and what goes
// back is the request's own bytes with only the checked signature written in. An answer that is not the Account's signature is `bad-signature`; what cannot be judged is `failed`.
import { hex } from '@scure/base'
import type { AnsweredKey, CryptoOperation, FinishResult, PlainValue } from '../../../wallet/crypto.js'
import { refundAnswer } from '../../../wallet/btc/answer-checks.js'
import { readSignedBitcoinTransaction } from '../../../wallet/btc/btc-signed.js'
import { readPsbt } from '../../../wallet/btc/psbt-inspect.js'
import { createSwapRefundCrypto } from '../../../wallet/btc/swap-refund-call.js'
import { createBtcCrypto } from './crypto.js'
import { keyOf } from './own.js'

export type Sent = { readonly id: string, readonly spends: readonly string[] }
export type Finished = FinishResult & { readonly sent?: Sent }

const isRecord = (value: unknown): value is { readonly [key: string]: PlainValue } => typeof value === 'object' && value !== null && !Array.isArray(value) && !(value instanceof Uint8Array)

/** The carry `ask.ts` wrote, or null for any other value (the carry of the first shape among them). */
export function askedCarry (carry: PlainValue | undefined): { readonly scheme: string, readonly path: string, readonly payload: Uint8Array, readonly refundKey?: Uint8Array } | null {
  if (!isRecord(carry) || carry.v !== 2 || typeof carry.scheme !== 'string' || typeof carry.path !== 'string' || !(carry.payload instanceof Uint8Array)) return null
  return { scheme: carry.scheme, path: carry.path, payload: carry.payload, ...(carry.refundKey instanceof Uint8Array ? { refundKey: carry.refundKey } : {}) }
}

/** The id a finished transaction has and the outpoints it spends, or undefined when it is not finished. */
function sentOf (result: PlainValue, payload: Uint8Array): Sent | undefined {
  const txHex = isRecord(result) ? result.txHex : undefined
  const signed = typeof txHex === 'string' ? readSignedBitcoinTransaction(hex.decode(txHex)) : null
  const tx = signed === null ? null : readPsbt(payload)
  if (signed === null || tx === null) return undefined
  const spends = Array.from({ length: tx.inputsLength }, (_, at) => tx.getInput(at)).flatMap(({ txid, index }) => txid === undefined || index === undefined ? [] : [`${hex.encode(txid)}:${String(index)}`])
  return { id: signed.txid, spends }
}

export async function finishAsked (operation: CryptoOperation, carry: PlainValue, signature: Uint8Array, keys: readonly AnsweredKey[]): Promise<Finished> {
  const asked = askedCarry(carry)
  if (asked === null) return { ok: false, reason: 'failed' }
  const none = { getTransaction: async () => null }
  if (operation.name === 'signLeafSpend') {
    const judged = refundAnswer({ scheme: asked.scheme, path: asked.path, payload: asked.payload }, (scheme, path) => keyOf(keys, { scheme, path }), signature)
    if (!judged.ok) return { ok: false, reason: judged.side === 'answer' ? 'bad-signature' : 'failed' }
    const refunder = createSwapRefundCrypto({ publicKey: async () => null })
    const finished = await refunder.finish({ name: 'signSwapRefund', args: operation.args }, { payload: asked.payload, refundKey: asked.refundKey ?? new Uint8Array() }, signature)
    if (!finished.ok) return finished
    const sent = sentOf(finished.result, asked.payload)
    return { ...finished, ...(sent === undefined ? {} : { sent }) }
  }
  const finished = await createBtcCrypto(none).finish(operation, operation.name === 'signMessage' ? asked.payload : { psbt: asked.payload }, signature, keys)
  if (!finished.ok) return finished
  const sent = operation.name === 'signTransaction' ? sentOf(finished.result, asked.payload) : undefined
  return { ...finished, ...(sent === undefined ? {} : { sent }) }
}
