// The Bitcoin half of a transfer. The wallet builds the PSBT; this reads it back before anything is signed: one output pays the payee exactly the amount, the only other output is the wallet's own
// change, and the fee is what the PSBT's inputs leave over, never a figure a node gave. The finished transaction is read again before it is kept. The one sender (`chain-transfer.ts`) sends the bytes
// and judges the leg.

import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js'
import { btcRateInBounds, MAX_BTC_FEE_RATE } from '../../../payments/fees.js'
import { bitcoinCovers, heldCoinsOf } from '../../../payments/network-fee.js'
import { decodeAddress } from '../../../wallet/btc/btc-address.js'
import { dataScriptOf, MAX_DATA_BYTES } from '../../../wallet/btc/btc-build.js'
import { readSignedBitcoinTransaction } from '../../../wallet/btc/btc-signed.js'
import { estimateVSize, readPsbt, viewInputsForFee, viewOutputs } from '../../../wallet/btc/psbt-inspect.js'
import { readSpendingTransaction } from '../../../wallet/btc/swap-spend.js'
import { sendFailure } from './chain-port.js'
import type { ChainPort } from './chain-port.js'
import type { ConfirmedLeg, Graces, LegState, Payer } from './executor.js'
import { checkBitcoinDeposit } from './bitcoin-deposit-check.js'
import type { DepositFault } from './bitcoin-deposit-check.js'
import { LegError, refuse, refuseFee, refuseFeeBounds, sentLately, SPEND_READ_STEP_MS } from './executor.js'
import type { BtcPort, SignPort } from './ports.js'
import { spendVerdict } from './spend-verdict.js'
import { buildAgainst, heldFor, psbtInputs, spendsVetted } from './unresolved-sends.js'
import type { UnresolvedSends } from './unresolved-sends.js'

export const EXECUTOR_ID = 'direct-transfer'

/** What done means for Bitcoin: the node reports the transaction in a block. One block, not six: taking a payment back is the payee's to do, and a longer wait would hold a page on `paying` for an hour. *Provisional*. */
export const BITCOIN_CONFIRMATIONS = 1

const DEPOSIT_FAULT_WORDS: Readonly<Record<DepositFault, string>> = {
  unreadable: 'the wallet built a payment that cannot be read',
  'fee-unknown': 'the fee of the payment cannot be known',
  'foreign-input': 'the payment spends a coin that is not the person\'s',
  'many-sources': 'the payment spends coins from more addresses than a refund can be kept for',
  'first-output': 'the payment does not pay the deposit address first',
  'memo-output': 'the payment does not carry the memo in its one data output',
  'extra-output': 'the payment pays something besides the deposit address and the person\'s change',
  'foreign-change': 'the change of the payment is not at an address of the person\'s',
  'fee-high': 'the fee of the payment is above what Orivon pays',
  'fee-low': 'the fee of the payment is below the rate asked for this deposit'
}

export interface BitcoinDeps {
  readonly now: () => number
  /** What the grace after a send is measured on: a quit or a crash cuts a send off before its stamp is saved, and a clock can be stepped. */
  readonly graces: Graces
  readonly btc: BtcPort
  readonly sign: SignPort
  /** The sends that were tried and that no node shows: a payment is built against the coins they spend. Left out, a payment is built from any coin. */
  readonly unresolved?: UnresolvedSends
}

const sameBytes = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((byte, at) => byte === b[at])

export async function startBitcoin (deps: BitcoinDeps, input: ConfirmedLeg, signal: AbortSignal): Promise<LegState> {
  const { leg, prepared, payer, destination } = input
  const amount = leg.output
  if (leg.input !== amount || prepared.input !== amount || prepared.output !== amount) return refuse('the amounts of the leg do not match')
  if (decodeAddress(destination) === null || prepared.target !== destination) return refuse('the prepared leg is not for this payee')
  const signed = await signPayment(deps, { payer, destination, amount }, signal)
  return {
    executor: EXECUTOR_ID,
    phase: 'signed',
    network: 'bitcoin',
    payer: payer.origin,
    from: signed.from,
    signedHex: bytesToHex(signed.raw),
    txid: signed.txid,
    expected: { kind: 'bitcoin', to: destination, amount: amount.toString() },
    signedAt: deps.now()
  }
}

/** The signed transaction of a payment, with the address it was paid from and its id. */
export interface SignedPayment {
  readonly from: string
  readonly raw: Uint8Array
  readonly txid: string
}

/**
 * Builds the payment of exactly `amount` to `destination` from the paying address's coins, reads the wallet's PSBT back before anything is
 * signed (one output pays the payee that amount, the only other output is the wallet's own change, the fee is what the inputs leave over),
 * has it signed on the payer's tab, and reads the signed bytes back. The leg that calls it has checked what the amount and the payee are.
 */
export async function signPayment (deps: BitcoinDeps, request: { readonly payer: Payer, readonly destination: string, readonly amount: bigint }, signal: AbortSignal): Promise<SignedPayment> {
  const { payer, destination, amount } = request
  const payee = decodeAddress(destination)
  if (payee === null) return refuse('the prepared leg is not for this payee')
  if (amount <= 0n || amount > BigInt(Number.MAX_SAFE_INTEGER)) return refuse('the amount cannot be paid')

  const from = await deps.btc.address(payer, signal)
  const rate = await deps.btc.feeRate(signal)
  if (!btcRateInBounds(rate)) return refuseFeeBounds(rate)
  const coins = await deps.btc.coins(from, signal)
  // Before anything is built: an earlier send of these coins whose coin is no longer listed is read again, and a payment from other coins is not built while it may be mined.
  const held = await heldFor(deps, from, coins, signal)
  // The planner offered the route on the same question: the coins this payment may take, and the network fee on top of the amount, at the rate the build will use. Every coin is judged,
  // because a payment held to the coins of an earlier send is built from the others when those cannot pay it, and when none can the refusal is the ledger's.
  const owned = heldCoinsOf(coins)
  if (owned === undefined && coins.length > 0) return refuse('the coins at the paying address are at addresses of both kinds, or of a kind a payment is not built from, and cannot be spent together')
  if (owned === undefined || !bitcoinCovers(owned, amount, rate, payee.script)) return refuseFee()

  const { built } = await buildAgainst(coins, held, amount, async (pool) => await deps.btc.build([{ address: destination, amountSats: Number(amount) }], rate, pool, payer, signal), (made) => psbtInputs(made.psbt))
  const tx = readPsbt(built.psbt)
  if (tx === null) return refuse('the wallet built a payment that cannot be read')
  const views = viewInputsForFee(tx)
  if (views.some((view) => view.amount === null || view.proof === 'none' || view.contradictory)) return refuse('the fee of the payment cannot be known')
  const outputs = viewOutputs(tx)
  const change = built.changeAddress === null ? null : decodeAddress(built.changeAddress)
  const toPayee = outputs.filter((output) => sameBytes(output.script, payee.script))
  const others = outputs.filter((output) => !sameBytes(output.script, payee.script))
  const exact = toPayee.length === 1 && toPayee[0]?.amount === amount
  const onlyChange = others.length === 0 || (others.length === 1 && change !== null && others.every((output) => sameBytes(output.script, change.script)))
  if (!exact || !onlyChange) return refuse('the payment does not pay what the leg says')
  const fee = views.reduce((sum, view) => sum + (view.amount ?? 0n), 0n) - outputs.reduce((sum, output) => sum + output.amount, 0n)
  if (fee < 0n || fee > BigInt(MAX_BTC_FEE_RATE) * BigInt(estimateVSize(tx, views))) return refuse('the fee of the payment is above what Orivon pays')

  const raw = await deps.sign.bitcoin(built.psbt, payer, signal)
  const read = readSignedBitcoinTransaction(raw)
  const same = read !== null && read.outputs.length === outputs.length && outputs.every((output) => read.outputs.some((made) => made.amount === output.amount && sameBytes(made.script, output.script)))
  if (read === null || !same || !spendsVetted(raw, views.map((view) => view.outpoint))) throw new LegError('refused', 'the signed transaction is not the payment that was confirmed')
  return { from, raw, txid: read.txid }
}

/** A deposit a facilitator asked for: where it goes, how much, the text it carries and the least rate it takes. */
export interface DepositRequest {
  readonly payer: Payer
  readonly to: string
  readonly amount: bigint
  readonly memo?: string
  /** The least satoshis per virtual byte the deposit must pay; the wallet's own rate is paid when it is higher. */
  readonly feeRate?: number
}

/**
 * Builds a deposit of exactly `amount` to the address the facilitator named, with the memo's data output, reads the PSBT back against all four (address, amount, memo, fee rate)
 * before the Account signs it, and reads the signed bytes back.
 */
export async function signDeposit (deps: BitcoinDeps, request: DepositRequest, signal: AbortSignal): Promise<SignedPayment> {
  const { payer, to, amount, memo } = request
  const target = decodeAddress(to)
  if (target === null) return refuse('the deposit address is not a Bitcoin address')
  if (amount <= 0n || amount > BigInt(Number.MAX_SAFE_INTEGER)) return refuse('the amount cannot be paid')
  const data = memo === undefined ? undefined : new TextEncoder().encode(memo)
  if (data !== undefined && data.length > MAX_DATA_BYTES) return refuse('the memo does not fit in a Bitcoin data output')

  const from = await deps.btc.address(payer, signal)
  const wallet = await deps.btc.feeRate(signal)
  if (!btcRateInBounds(wallet)) return refuseFeeBounds(wallet)
  const rate = Math.max(wallet, request.feeRate ?? 0)
  if (!btcRateInBounds(rate)) return refuseFeeBounds(rate, 'the facilitator asks a fee rate above what Orivon pays')
  const coins = await deps.btc.coins(from, signal)
  const held = await heldFor(deps, from, coins, signal)
  const owned = heldCoinsOf(coins)
  if (owned === undefined && coins.length > 0) return refuse('the coins at the paying address are at addresses of both kinds, or of a kind a payment is not built from, and cannot be spent together')
  const extra = data === undefined ? [] : [dataScriptOf(data)]
  if (owned === undefined || !bitcoinCovers(owned, amount, rate, target.script, extra)) return refuseFee()

  const outputs = [{ address: to, amountSats: Number(amount) }, ...(data === undefined ? [] : [{ data: bytesToHex(data) }])]
  const { built, pool } = await buildAgainst(coins, held, amount, async (spendable) => await deps.btc.build(outputs, rate, spendable, payer, signal), (made) => psbtInputs(made.psbt))
  const plan = { to, amountSats: amount, ...(memo === undefined ? {} : { memo }), ...(request.feeRate === undefined ? {} : { minRate: request.feeRate }) }
  const checked = checkBitcoinDeposit(built, plan, pool)
  if (typeof checked === 'string') return refuse(DEPOSIT_FAULT_WORDS[checked])

  const raw = await deps.sign.bitcoin(built.psbt, payer, signal)
  const read = readSignedBitcoinTransaction(raw)
  const same = read !== null && read.outputs.length === checked.outputs.length && checked.outputs.every((output, at) => read.outputs[at]?.amount === output.amount && sameBytes(read.outputs[at]?.script ?? new Uint8Array(), output.script))
  if (read === null || !same || !spendsVetted(raw, checked.inputs)) throw new LegError('refused', 'the signed transaction is not the payment that was confirmed')
  return { from, raw, txid: read.txid }
}

/**
 * Whether a coin the signed transaction spends has been spent by another transaction that `SUPERSEDED_CONFIRMATIONS` blocks lie on and that is proved to be the person's (one this
 * wallet signed, or one whose bytes carry the person's signature for the coin: `spendVerdict`), so the transaction can never be mined. `false` while every coin is unspent, or spent by
 * a transaction nothing proves, undefined when a node could not say (or the coins were read a moment ago): a send that cannot be proved dead is waited on. Read through the routed
 * Bitcoin node, at most once in `SPEND_READ_STEP_MS` for one send.
 */
async function supersededSend (deps: Pick<BitcoinDeps, 'btc' | 'graces' | 'unresolved'>, state: LegState, signal: AbortSignal): Promise<boolean | undefined> {
  const last = deps.graces.spendReads.get(state.txid)
  if (last !== undefined && deps.graces.monotonic() - last < SPEND_READ_STEP_MS) return undefined
  deps.graces.spendReads.set(state.txid, deps.graces.monotonic())
  const spends = readSpendingTransaction(hexToBytes(state.signedHex))
  if (spends === null) return undefined
  let unsaid = false
  for (const input of spends.inputs) {
    const verdict = await spendVerdict(deps, input, state.txid, signal)
    if (verdict === 'verified') return true
    if (verdict === 'unsaid') unsaid = true
  }
  return unsaid ? undefined : false
}

/** Bitcoin's side of the one sender: a transaction is shown by its confirmations, and one no node shows is `replaced` when another proved the person's has taken a coin of it. No node's answer is proven. */
export function createCoinsPort (deps: Pick<BitcoinDeps, 'btc' | 'graces' | 'unresolved'>): ChainPort {
  return {
    send: async (state, signal) => await deps.btc.send(hexToBytes(state.signedHex), signal).then(() => 'sent' as const, (error: unknown) => {
      const answer = sendFailure(error)
      // A node that did not answer the first send may have passed the bytes on, so it counts as tried and its coins are held against a new payment.
      return answer === 'unsent' && state.phase === 'signed' ? 'unknown' : answer
    }),
    async look (state, signal) {
      const confirmations = await deps.btc.confirmations(state.txid, signal).catch((): undefined => undefined)
      if (confirmations === undefined) return undefined
      // The read of what spends the coins of a send is kept only while the send is waited on.
      if (confirmations !== null) deps.graces.spendReads.delete(state.txid)
      if (confirmations !== null) return { state: confirmations >= BITCOIN_CONFIRMATIONS ? 'mined' : 'known', proven: false }
      // Inside the grace of a send its coins say nothing yet; a send given up is read whatever the time.
      if (state.phase !== 'failed' && sentLately(state, deps.graces)) return { state: 'none', proven: false }
      const taken = await supersededSend(deps, state, signal) === true
      if (taken) deps.graces.spendReads.delete(state.txid)
      return { state: taken ? 'replaced' : 'none', proven: false }
    },
    next: async () => undefined
  }
}
