// The Bitcoin half of the direct transfer. The wallet builds the PSBT; this reads it back before anything is signed: one output pays the
// payee exactly the amount, the only other output is the wallet's own change, and the fee is what the PSBT's inputs leave over, never a
// figure a node gave. The finished transaction is read again before it is kept, and the leg is done only when the node reports it mined.

import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js'
import { btcRateInBounds, MAX_BTC_FEE_RATE } from '../../../payments/fees.js'
import { bitcoinCovers, heldCoinsOf } from '../../../payments/network-fee.js'
import { decodeAddress } from '../../../wallet/btc/btc-address.js'
import { readSignedBitcoinTransaction } from '../../../wallet/btc/btc-signed.js'
import { estimateVSize, readPsbt, viewInputsForFee, viewOutputs } from '../../../wallet/btc/psbt-inspect.js'
import type { ConfirmedLeg, Graces, LegState, Payer } from './executor.js'
import { failed, isAbsorbing, LegError, NOT_SENT_FAILURE, refuse, refuseFee, sentLately, stampSend } from './executor.js'
import type { BtcPort, SignPort } from './ports.js'
import { PortError } from './ports.js'

export const EXECUTOR_ID = 'direct-transfer'

/** What done means for Bitcoin: the node reports the transaction in a block. One block, not six: taking a payment back is the payee's to do, and a longer wait would hold a page on `paying` for an hour. *Provisional*. */
export const BITCOIN_CONFIRMATIONS = 1
/** How long a broadcast transaction may stay unknown to the node, sent again each time, before the leg is called failed: the mempool dropped it. */
export const MEMPOOL_GIVE_UP_MS = 72 * 3_600_000
/** How often a read that finds the transaction moves `seenAt`: a step that saw it a moment ago leaves the saved state as it is. */
export const SEEN_STEP_MS = 600_000

export interface BitcoinDeps {
  readonly now: () => number
  /** What the grace after a send is measured on: a quit or a crash cuts a send off before its stamp is saved, and a clock can be stepped. */
  readonly graces: Graces
  readonly btc: BtcPort
  readonly sign: SignPort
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
  if (!btcRateInBounds(rate)) return refuse('the network asks a fee above what Orivon pays')
  const coins = await deps.btc.coins(from, signal)
  // The planner offered the route on the same question: the coins this payment takes, and the network fee on top of the amount, at the rate the build will use.
  const held = heldCoinsOf(coins)
  if (held === undefined && coins.length > 0) return refuse('the coins at the paying address are at addresses of both kinds, or of a kind a payment is not built from, and cannot be spent together')
  const holds = held !== undefined && bitcoinCovers(held, amount, rate, payee.script)
  if (!holds) return refuseFee()

  const built = await deps.btc.build([{ address: destination, amountSats: Number(amount) }], rate, coins, payer, signal)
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
  if (read === null || !same) throw new LegError('refused', 'the signed transaction is not the payment that was confirmed')
  return { from, raw, txid: read.txid }
}

/** `resend: false` leaves a transaction the node does not know unsent, for a leg that must not lock coins any more. */
export async function advanceBitcoin (deps: BitcoinDeps, state: LegState, signal: AbortSignal, options: { readonly resend?: boolean } = {}): Promise<LegState> {
  if (isAbsorbing(state.phase)) return state
  const raw = hexToBytes(state.signedHex)
  let current = state
  // Whether a send was made in this step, taken or timed out: the same bytes are not sent again in it, and the leg is not called dropped in it.
  let tried = false
  if (current.phase === 'signed') {
    try {
      await deps.btc.send(raw, signal)
      tried = true
      current = { ...stampSend(deps.graces, current), phase: 'broadcast' }
    } catch (error) {
      if (!(error instanceof PortError) || (error.kind !== 'unknown' && error.kind !== 'rejected')) return current
      if (error.kind === 'unknown') {
        // A send that timed out, or was cut off by the quit, may have been taken: the leg stays signed and stamped, and the node is read at once (a first send
        // that was mined is paid), so that neither a refusal of the next send nor a node that does not list the transaction yet ends it as never sent until a grace has passed.
        tried = true
        current = stampSend(deps.graces, current)
      } else {
        // The node may already hold these bytes (a restart between the send and the save).
        const known = await deps.btc.confirmations(current.txid, signal).catch(() => undefined)
        if (known === undefined) return current
        if (known === null) return sentLately(current, deps.graces) ? current : failed(current, 'the network did not accept the payment')
        current = { ...current, phase: 'broadcast', broadcastAt: current.broadcastAt ?? deps.now() }
      }
    }
  }
  const confirmations = await deps.btc.confirmations(current.txid, signal).catch(() => undefined)
  if (confirmations === undefined) return current
  if (confirmations === null) {
    // The same bytes again, before any give-up: a node that forgot the transaction takes it back, and one that knows it says so. A resend the node took, or that
    // timed out, is a send recorded: the three days and the grace count from it, and the leg is not called dropped in the step that made it.
    if (!tried && options.resend !== false) {
      const sent = await deps.btc.send(raw, signal).then(() => 'taken' as const, (error: unknown) => error instanceof PortError && error.kind === 'unknown' ? 'unknown' as const : 'refused' as const)
      if (sent !== 'refused') return stampSend(deps.graces, current)
    }
    if (tried) return current
    const last = Math.max(current.broadcastAt ?? current.signedAt, current.seenAt ?? 0)
    return deps.now() - last > MEMPOOL_GIVE_UP_MS && !sentLately(current, deps.graces) ? failed(current, 'the network dropped the payment') : current
  }
  if (confirmations >= BITCOIN_CONFIRMATIONS) return { ...current, phase: 'done', delivered: current.expected.amount }
  // Seen in the mempool or in a block: the three days a node may stay without the transaction count from the last time a read found it, moved at most once
  // in SEEN_STEP_MS so that a poll every few seconds does not write the file each time.
  const now = deps.now()
  return { ...current, phase: 'confirming', ...(current.seenAt === undefined || now - current.seenAt >= SEEN_STEP_MS ? { seenAt: now } : {}) }
}

/** A leg signed and never sent: given up when the node does not know the bytes; as it is when it does; undefined when that cannot be read. */
export async function abandonBitcoin (deps: BitcoinDeps, state: LegState, signal: AbortSignal): Promise<LegState | undefined> {
  if (state.phase !== 'signed') return state
  // A send that timed out or a restart between a send and its save leaves the leg signed while the network may still be about to show it: inside the grace it waits.
  if (sentLately(state, deps.graces)) return undefined
  const seen = await deps.btc.confirmations(state.txid, signal).then((count) => ({ count }), () => undefined)
  if (seen === undefined) return undefined
  return seen.count === null ? failed(state, NOT_SENT_FAILURE) : state
}
