// A move of bitcoin as the wire gives it: a transfer to an address, or a deposit a facilitator asked for, which may carry a memo and a least rate. Any other kind is not one Bitcoin makes.
import { BTC_ASSET } from './assets.js'

export interface BtcMove {
  readonly kind: 'transfer' | 'deposit'
  readonly to: string
  readonly amount: bigint
  readonly memo?: string
  /** Satoshis per virtual byte the deposit must pay at the least. */
  readonly feeRate?: number
}

const AMOUNT = /^[0-9]{1,19}$/
const RATE = /^\d{1,9}(?:\.\d{1,9})?$/

/** The move, or null for anything that is not a Bitcoin payment. */
export function btcMove (value: unknown): BtcMove | null {
  if (typeof value !== 'object' || value === null) return null
  const { kind, asset, to, amount, data, value: sent, gas, memo, feeRate } = value as Record<string, unknown>
  if (kind !== 'transfer' && kind !== 'deposit') return null
  if (data !== undefined || sent !== undefined || gas !== undefined || (asset !== undefined && asset !== BTC_ASSET)) return null
  if (typeof to !== 'string' || typeof amount !== 'string' || !AMOUNT.test(amount)) return null
  if (kind === 'transfer' && (memo !== undefined || feeRate !== undefined)) return null
  if ((memo !== undefined && typeof memo !== 'string') || (feeRate !== undefined && (typeof feeRate !== 'string' || !RATE.test(feeRate)))) return null
  return { kind, to, amount: BigInt(amount), ...(memo === undefined ? {} : { memo }), ...(feeRate === undefined ? {} : { feeRate: Number(feeRate) }) }
}
