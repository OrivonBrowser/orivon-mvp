// The read of a Boltz lockup that was given up for want of a block, and whose swap is kept: with no limit of time, the chain is read for it, and the leg goes on to its refund,
// ends paid, or ends the watch. It signs and sends nothing itself: the refund it opens is the one the executor makes, after the person's answer.
import { BITCOIN_CONFIRMATIONS } from './bitcoin-transfer.js'
import type { BoltzPorts } from './boltz-ports.js'
import { failed, isWatchedLockup, LOCKUP_REFUNDED_FAILURE, LOCKUP_SPENT_ELSEWHERE_FAILURE } from './executor.js'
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
  readonly keptAt: (address: string) => Kept | null
  readonly lockupOf: (state: LegState, kept: Kept) => Lockup | null
  readonly spendOf: (ports: BoltzPorts, kept: Kept, lockup: Lockup, signal: AbortSignal) => Promise<Spend>
  readonly claimed: (state: LegState, kept: Kept, preimage: Uint8Array) => LegState
}

/** Whether a block holds transaction `txid`: the node counts a confirmation for it, or the swap address lists it with the height of a block. */
async function inBlock (ports: BoltzPorts, txid: string, address: string, signal: AbortSignal): Promise<boolean> {
  const seen = await ports.btc.confirmations(txid, signal).catch(() => undefined)
  if (seen !== undefined && seen !== null && seen >= BITCOIN_CONFIRMATIONS) return true
  const touch = (await ports.chain.history(address, signal).catch(() => undefined))?.find((entry) => entry.txid === txid)
  return touch !== undefined && touch.height !== null
}

export function createLockupWatch (c: LockupWatchContext): (state: LegState, signal: AbortSignal) => Promise<LegState> {
  /**
   * One read of the chain for a lockup that was given up and whose swap is kept, with no limit on the time since. The refund height has been reached and the
   * coins are unspent at the swap address, held by a block: the leg is `refund-pending`, and the refund the runner then runs signs the script-path refund to the person's
   * own fresh address, after the person confirms it (this asks for no signature itself). The chain shows the coins claimed for the invoice, taken back by this wallet's
   * refund (in a block), or spent some other way: the leg ends as that and the swap is settled, so nothing reads the chain for it again. Anything else, a coin no block holds
   * yet or a read that failed, leaves the leg as it is for the next read.
   */
  async function watch (state: LegState, signal: AbortSignal): Promise<LegState> {
    if (!isWatchedLockup(state)) return state
    const kept = c.keptAt(state.expected.to)
    const lockup = kept === null ? null : c.lockupOf(state, kept)
    if (kept === null || lockup === null || kept.record.settledAt !== undefined) return state
    const say = (what: string): void => { c.log(`[payments] watch of swap ${kept.record.id} (address ${kept.record.address}, lockup ${lockup.txid}, refund height ${String(kept.record.timeoutBlockHeight)}): ${what}`) }
    const ports = c.portsFor(state.payer)
    const { failure: _given, ...open } = state
    const tip = await ports.chain.tip(signal).catch(() => undefined)
    if (tip === undefined) { say('the height of the chain could not be read'); return state }
    if (tip < kept.record.timeoutBlockHeight) { say(`the chain is at ${String(tip)}, the refund is not due`); return state }
    const coins = await ports.chain.unspent(kept.record.address, signal).catch(() => undefined)
    if (coins === undefined) { say('the coins at the swap address could not be read'); return state }
    if (coins.some((coin) => coin.txid === lockup.txid && coin.index === lockup.vout && BigInt(coin.sats) === lockup.sats)) {
      if (!await inBlock(ports, lockup.txid, kept.record.address, signal)) { say('the lockup is at the swap address and no block holds it yet'); return state }
      say('a block holds the lockup and it is unspent: its refund is due')
      return { ...open, phase: 'refund-pending', refundAfterBlock: kept.record.timeoutBlockHeight }
    }
    // Not unspent: either the chain never had the lockup, or something spent it.
    const listed = await ports.chain.history(kept.record.address, signal).catch(() => undefined)
    if (listed === undefined || !listed.some((entry) => entry.txid === lockup.txid)) { say('the lockup is not on the chain'); return state }
    const spend = await c.spendOf(ports, kept, lockup, signal).catch(() => undefined)
    if (spend === undefined || spend.kind === 'none') { say('the lockup is listed and nothing shows it unspent or spent'); return state }
    if (spend.kind === 'claim') { say('the service claimed the lockup with the preimage of the invoice'); return c.claimed(open, kept, spend.preimage) }
    if (spend.kind === 'refund') {
      const mined = await ports.btc.confirmations(spend.txid, signal).catch(() => null)
      if (mined === null || mined < BITCOIN_CONFIRMATIONS) { say('a refund spends the lockup and no block holds it yet'); return state }
      c.settle(kept.record.id)
      say('a block holds a refund of this wallet\'s: the coins are back')
      return failed(open, LOCKUP_REFUNDED_FAILURE)
    }
    c.settle(kept.record.id)
    say('the lockup was spent in a way that is neither the claim nor the refund: the watch ends')
    return failed(open, LOCKUP_SPENT_ELSEWHERE_FAILURE)
  }

  return watch
}
