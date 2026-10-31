// The Bitcoin half of the direct transfer. The wallet builds the PSBT; this reads it back before anything is signed: one output pays the
// payee exactly the amount, the only other output is the wallet's own change, and the fee is what the PSBT's inputs leave over, never a
// figure a node gave. The finished transaction is read again before it is kept, and the leg is done only when the node reports it mined.

import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js'
import { btcRateInBounds, MAX_BTC_FEE_RATE } from '../../../payments/fees.js'
import { decodeAddress } from '../../../wallet/btc/btc-address.js'
import { readSignedBitcoinTransaction } from '../../../wallet/btc/btc-signed.js'
import { estimateVSize, readPsbt, viewInputsForFee, viewOutputs } from '../../../wallet/btc/psbt-inspect.js'
import type { ConfirmedLeg, LegState } from './executor.js'
import { failed, isAbsorbing, LegError, refuse } from './executor.js'
import type { BtcPort, SignPort } from './ports.js'
import { PortError } from './ports.js'

export const EXECUTOR_ID = 'direct-transfer'

/** What done means for Bitcoin: the node reports the transaction in a block. One block, not six: taking a payment back is the payee's to do, and a longer wait would hold a page on `paying` for an hour. *Provisional*. */
export const BITCOIN_CONFIRMATIONS = 1
/** How long a broadcast transaction may stay unknown to the node, sent again each time, before the leg is called failed: the mempool dropped it. */
export const MEMPOOL_GIVE_UP_MS = 72 * 3_600_000
/** How long a refusal of bytes the explorer does not know yet is waited out: the node may say "already known" before the explorer has indexed the transaction. */
export const REFUSAL_GRACE_MS = 600_000

export interface BitcoinDeps {
  readonly now: () => number
  readonly btc: BtcPort
  readonly sign: SignPort
}

const sameBytes = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((byte, at) => byte === b[at])

export async function startBitcoin (deps: BitcoinDeps, input: ConfirmedLeg, signal: AbortSignal): Promise<LegState> {
  const { leg, prepared, payer, destination } = input
  const amount = leg.output
  if (leg.input !== amount || prepared.input !== amount || prepared.output !== amount) return refuse('the amounts of the leg do not match')
  const payee = decodeAddress(destination)
  if (payee === null || prepared.target !== destination) return refuse('the prepared leg is not for this payee')
  if (amount <= 0n || amount > BigInt(Number.MAX_SAFE_INTEGER)) return refuse('the amount cannot be paid')

  const from = await deps.btc.address(payer, signal)
  const rate = await deps.btc.feeRate(signal)
  if (!btcRateInBounds(rate)) return refuse('the network asks a fee above what Orivon pays')
  const coins = await deps.btc.coins(from, signal)
  if (coins.reduce((sum, coin) => sum + BigInt(coin.sats), 0n) < amount) return refuse('the paying address does not hold enough for this payment')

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
  return {
    executor: EXECUTOR_ID,
    phase: 'signed',
    network: 'bitcoin',
    payer: payer.origin,
    from,
    signedHex: bytesToHex(raw),
    txid: read.txid,
    expected: { kind: 'bitcoin', to: destination, amount: amount.toString() },
    signedAt: deps.now()
  }
}

export async function advanceBitcoin (deps: BitcoinDeps, state: LegState, signal: AbortSignal): Promise<LegState> {
  if (isAbsorbing(state.phase)) return state
  const raw = hexToBytes(state.signedHex)
  let current = state
  let sent = false
  if (current.phase === 'signed') {
    try {
      await deps.btc.send(raw, signal)
      sent = true
      current = { ...current, phase: 'broadcast', broadcastAt: deps.now() }
    } catch (error) {
      if (!(error instanceof PortError) || error.kind !== 'rejected') return current
      // The node may already hold these bytes (a restart between the send and the save).
      if (await deps.btc.confirmations(current.txid, signal).catch(() => null) === null) {
        return deps.now() - current.signedAt > REFUSAL_GRACE_MS ? failed(current, 'the network did not accept the payment') : current
      }
      current = { ...current, phase: 'broadcast', broadcastAt: current.broadcastAt ?? deps.now() }
    }
  }
  const confirmations = await deps.btc.confirmations(current.txid, signal).catch(() => undefined)
  if (confirmations === undefined) return current
  if (confirmations === null) {
    if (deps.now() - (current.broadcastAt ?? current.signedAt) > MEMPOOL_GIVE_UP_MS) return failed(current, 'the network dropped the payment')
    // The same bytes again: a node that forgot the transaction takes it back, and one that knows it says so.
    if (!sent) await deps.btc.send(raw, signal).catch(() => undefined)
    return current
  }
  return confirmations >= BITCOIN_CONFIRMATIONS ? { ...current, phase: 'done' } : { ...current, phase: 'confirming' }
}
