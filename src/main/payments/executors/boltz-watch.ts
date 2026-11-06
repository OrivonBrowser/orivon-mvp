// The read of a Boltz lockup that was given up for want of a block, and whose swap is kept: with no limit of time, the chain is read for it, and the leg goes on to its refund,
// ends paid, or ends the watch. It signs and sends nothing itself: the refund it opens is the one the executor makes, after the person's answer.
import { BITCOIN_CONFIRMATIONS } from './bitcoin-transfer.js'
import type { BoltzPorts } from './boltz-ports.js'
import { endedAs, isWatchedLockup } from './executor.js'
import { currentPayment, paymentLine } from './payment-scope.js'
import type { LegState } from './executor.js'
import type { RebuiltSwap } from '../../../payments/facilitators/boltz-record.js'
import type { Lockup } from '../../../wallet/btc/swap-refund.js'
import type { KeptSwap } from '../swap-store.js'

/** A kept swap and what the browser rebuilt from its record. */
export interface Kept {
  readonly record: KeptSwap
  readonly rebuilt: RebuiltSwap
}

/** What spent the lockup, as far as the chain shows. `wrong`: a claim whose preimage is not the one of the invoice. */
export type Spend =
  | { readonly kind: 'claim', readonly preimage: Uint8Array }
  | { readonly kind: 'refund', readonly txid: string }
  | { readonly kind: 'wrong' | 'other' | 'none' }

/** What the watch asks of the executor it is part of. */
export interface LockupWatchContext {
  readonly portsFor: (origin: string) => BoltzPorts
  readonly settle: (swapId: string) => void
  readonly log: (message: string) => void
  /** Names a swap or a lockup in a log line: an index local to this launch, never an identifier, an address or a transaction id. */
  readonly label: (key: string) => string
  readonly keptAt: (address: string) => Kept | null
  readonly lockupOf: (state: LegState, kept: Kept) => Lockup | null
  readonly spendOf: (ports: BoltzPorts, kept: Kept, lockup: Lockup, signal: AbortSignal) => Promise<Spend>
  readonly claimed: (state: LegState, kept: Kept, preimage: Uint8Array) => LegState
  /** Whether a coin the lockup spends is proved spent by another of the person's transactions that blocks hold, so the lockup can never be mined. */
  readonly superseded: (state: LegState, ports: BoltzPorts, signal: AbortSignal) => Promise<boolean>
}

/** Whether a block holds transaction `txid`: the node counts a confirmation for it, or the swap address lists it with the height of a block. */
async function inBlock (ports: BoltzPorts, txid: string, address: string, signal: AbortSignal): Promise<boolean> {
  const seen = await ports.btc.confirmations(txid, signal).catch(() => undefined)
  if (seen !== undefined && seen !== null && seen >= BITCOIN_CONFIRMATIONS) return true
  const touch = (await ports.chain.history(address, signal).catch(() => undefined))?.find((entry) => entry.txid === txid)
  return touch !== undefined && touch.height !== null
}

export function createLockupWatch (c: LockupWatchContext): (state: LegState, signal: AbortSignal) => Promise<LegState> {
  /** What was last said of each swap, so that a read an hour later that finds the same says nothing again. */
  const said = new Map<string, string>()

  /**
   * One read of the chain for a lockup that was given up and whose swap is kept, with no limit on the time since. The refund height has been reached and the
   * coins are unspent at the swap address, held by a block: the leg is `refund-pending`, and the refund the runner then runs signs the script-path refund to the person's
   * own fresh address, after the person confirms it (this asks for no signature itself). The chain shows the coins claimed for the invoice, taken back by this wallet's
   * refund (in a block), or spent some other way: the leg ends as that and the swap is settled, so nothing reads the chain for it again. A swap that is no longer kept, or
   * whose record does not match the lockup, ends the watch as well, and so does one whose record is already settled (with words of its own), and so does a coin of the lockup spent by another of the person's transactions that a block holds: the
   * lockup can never be mined. Anything else, a coin no block holds yet or a read that failed, leaves the leg as it is for the next read.
   */
  async function watch (state: LegState, signal: AbortSignal): Promise<LegState> {
    if (!isWatchedLockup(state)) return state
    const { failure: _given, ending: _end, ...open } = state
    const kept = c.keptAt(state.expected.to)
    const lockup = kept === null ? null : c.lockupOf(state, kept)
    if (kept === null || lockup === null) {
      c.log(paymentLine(currentPayment(), `watch of ${c.label(state.txid)}: the swap is not kept or its record does not match the lockup, so the watch ends`))
      return endedAs(open, 'watch-ended')
    }
    if (kept.record.settledAt !== undefined) {
      c.log(paymentLine(currentPayment(), `watch of ${c.label(state.txid)}: the swap is settled, so the watch ends`))
      return endedAs(open, 'swap-settled')
    }
    const say = (what: string): void => {
      if (said.get(kept.record.id) === what) return
      said.set(kept.record.id, what)
      c.log(paymentLine(currentPayment(), `watch of ${c.label(state.txid)}: ${what}`))
    }
    const ports = c.portsFor(state.payer)
    const tip = await ports.chain.tip(signal).catch(() => undefined)
    if (tip === undefined) { say('the height of the chain could not be read'); return state }
    if (tip < kept.record.timeoutBlockHeight) { say('the refund height has not been reached'); return state }
    const coins = await ports.chain.unspent(kept.record.address, signal).catch(() => undefined)
    if (coins === undefined) { say('the coins at the swap address could not be read'); return state }
    if (coins.some((coin) => coin.txid === lockup.txid && coin.index === lockup.vout && BigInt(coin.sats) === lockup.sats)) {
      if (!await inBlock(ports, lockup.txid, kept.record.address, signal)) { say('the lockup is at the swap address and no block holds it yet'); return state }
      say('a block holds the lockup and it is unspent: its refund is due')
      return { ...open, phase: 'refund-pending', refundAfterBlock: kept.record.timeoutBlockHeight }
    }
    // Not unspent: either the chain never had the lockup, or something spent it.
    const listed = await ports.chain.history(kept.record.address, signal).catch(() => undefined)
    if (listed === undefined || !listed.some((entry) => entry.txid === lockup.txid)) {
      // A lockup the chain never had cannot be mined once a coin it spends is spent by a transaction that is proved to be the person's: the swap is let go, and nothing was locked.
      if (listed !== undefined && await c.superseded(state, ports, signal)) {
        c.settle(kept.record.id)
        say('a coin the lockup spends was spent by another of your payments that a block holds: the lockup can never be mined, and the watch ends')
        return endedAs(open, 'superseded')
      }
      say('the lockup is not on the chain')
      return state
    }
    const spend = await c.spendOf(ports, kept, lockup, signal).catch(() => undefined)
    if (spend === undefined || spend.kind === 'none') { say('the lockup is listed and nothing shows it unspent or spent'); return state }
    if (spend.kind === 'claim') { say('the service claimed the lockup with the preimage of the invoice'); return c.claimed(open, kept, spend.preimage) }
    if (spend.kind === 'refund') {
      const mined = await ports.btc.confirmations(spend.txid, signal).catch(() => null)
      if (mined === null || mined < BITCOIN_CONFIRMATIONS) { say('a refund spends the lockup and no block holds it yet'); return state }
      c.settle(kept.record.id)
      say('a block holds a refund of this wallet\'s: the coins are back')
      return endedAs(open, 'lockup-refunded')
    }
    c.settle(kept.record.id)
    say('the lockup was spent in a way that is neither the claim nor the refund: the watch ends')
    return endedAs(open, 'lockup-spent-elsewhere')
  }

  return watch
}
