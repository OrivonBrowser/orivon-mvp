// What a Bitcoin deposit's PSBT must be before it is signed, whoever built it: output 0 pays the deposit address exactly the amount, the one data output (when the deposit has a memo) is the memo's
// script, anything else is the person's own change, every input is a coin that was handed to the wallet, and the fee is what the inputs leave over, between the rate asked and the most Orivon pays.
// The check reads the transaction itself and believes nothing the wallet says of it but where its change goes. The THORChain deposit and a third party's deposit both call it.

import { bytesToHex } from '@noble/hashes/utils.js'
import { MAX_BTC_FEE_RATE } from '../../../payments/fees.js'
import { decodeAddress } from '../../../wallet/btc/btc-address.js'
import { dataScriptOf } from '../../../wallet/btc/btc-build.js'
import { estimateVSize, readPsbt, viewInputsForFee, viewOutputs } from '../../../wallet/btc/psbt-inspect.js'
import type { Coin } from './ports.js'

/** The share of the rate a deposit must pay, in percent: the size of a transaction is estimated before it is signed, so a hair under the rate is not a refusal. */
const RATE_FLOOR_PERCENT = 95n

/** What the deposit is held to. */
export interface DepositPlan {
  /** The address output 0 pays. */
  readonly to: string
  readonly amountSats: bigint
  /** The text of the one data output; none means no data output at all. */
  readonly memo?: string
  /** The most addresses the coins it spends may lie at: a refund that goes to the first input needs few. Left out, any number. */
  readonly maxSources?: number
  /** Satoshis per virtual byte the fee must reach, less the share the estimate may be off by. Left out, any fee up to the most Orivon pays. */
  readonly minRate?: number
  /** The output scripts (hexadecimal) of every address of the person's and of the route's accounts. Given, each input and the change must lie at one of them. */
  readonly own?: ReadonlySet<string>
}

/** Why a PSBT is not the deposit: each is a fixed word the callers put in their own. */
export type DepositFault = 'unreadable' | 'fee-unknown' | 'foreign-input' | 'many-sources' | 'first-output' | 'memo-output' | 'extra-output' | 'foreign-change' | 'fee-high' | 'fee-low'

export interface CheckedDeposit {
  readonly outputs: readonly { readonly script: Uint8Array, readonly amount: bigint }[]
  /** The addresses of the coins the deposit spends: where a refund would come back to. */
  readonly spentFrom: readonly string[]
  /** The coins it spends, as `<txid>:<index>`. */
  readonly inputs: readonly string[]
}

const sameBytes = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((byte, at) => byte === b[at])

/** The fault of a PSBT that is not the deposit the plan describes, or what it spends and pays. `fed` are the coins the wallet was handed to build from. */
export function checkBitcoinDeposit (built: { readonly psbt: Uint8Array, readonly changeAddress: string | null }, plan: DepositPlan, fed: readonly Coin[]): CheckedDeposit | DepositFault {
  const tx = readPsbt(built.psbt)
  if (tx === null) return 'unreadable'
  const views = viewInputsForFee(tx)
  if (views.length === 0 || views.some((view) => view.amount === null || view.proof === 'none' || view.contradictory)) return 'fee-unknown'
  const handed = new Map(fed.map((coin) => [`${coin.txid}:${String(coin.index)}`, coin]))
  const spentFrom = new Set<string>()
  for (const view of views) {
    const coin = handed.get(view.outpoint)
    const script = coin === undefined ? null : decodeAddress(coin.address)?.script
    if (coin === undefined || script === null || script === undefined || view.script === null || !sameBytes(script, view.script) || view.amount !== BigInt(coin.sats)) return 'foreign-input'
    if (plan.own !== undefined && !plan.own.has(bytesToHex(script))) return 'foreign-input'
    spentFrom.add(coin.address)
  }
  if (plan.maxSources !== undefined && spentFrom.size > plan.maxSources) return 'many-sources'
  const outputs = viewOutputs(tx)
  const target = decodeAddress(plan.to)
  const [first, ...rest] = outputs
  if (target === null || first === undefined || !sameBytes(first.script, target.script) || first.amount !== plan.amountSats) return 'first-output'
  let others = rest
  if (plan.memo !== undefined) {
    const [second, ...after] = rest
    if (second === undefined || second.amount !== 0n || !sameBytes(second.script, dataScriptOf(new TextEncoder().encode(plan.memo)))) return 'memo-output'
    others = after
  }
  const change = built.changeAddress === null ? null : decodeAddress(built.changeAddress)
  const [pays, ...surplus] = others
  if (surplus.length > 0 || (pays !== undefined && (change === null || !sameBytes(pays.script, change.script)))) return 'extra-output'
  if (pays !== undefined && plan.own !== undefined && !plan.own.has(bytesToHex(pays.script))) return 'foreign-change'
  const fee = views.reduce((sum, view) => sum + (view.amount ?? 0n), 0n) - outputs.reduce((sum, output) => sum + output.amount, 0n)
  const size = BigInt(estimateVSize(tx, views))
  if (fee < 0n || fee > BigInt(MAX_BTC_FEE_RATE) * size) return 'fee-high'
  if (plan.minRate !== undefined && fee * 100n < BigInt(Math.ceil(plan.minRate)) * size * RATE_FLOOR_PERCENT) return 'fee-low'
  return { outputs, spentFrom: [...spentFrom], inputs: views.map((view) => view.outpoint) }
}
