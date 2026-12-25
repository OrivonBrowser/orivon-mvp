// The sends of this launch that spend coins (Bitcoin's), that were tried and that no node shows yet. A send the network has not shown may still be mined by a node that has it, so a payment built from
// other coins could be mined beside it and the person would pay twice. A new payment is therefore built against the coins such a send spends (`move-signer.ts`), so that at most one of the two can be
// mined, and is refused when that cannot be done. The ledger also knows which of its own transactions a node showed, which is what may be believed as the spender of a coin.

import { createLabels } from './log-labels.js'
import { currentPayment, paymentLine } from './payment-scope.js'
import { isLateArrival, isUnresolvedSend } from './executor.js'
import type { LegState } from './executor.js'

/** Why a payment is refused while an earlier send from the same address may still be mined and the payment cannot be built against its coins: they cannot also pay it, or are no longer listed. */
export const UNRESOLVED_REFUSAL = 'this payment was not made: an earlier payment from this address was sent and nothing proves what became of it, so it may still arrive, and this one could be mined beside it. Dismiss the earlier payment to pay again, knowing that both could then be mined'

/** Why a payment is refused when what the wallet built does not spend a coin of every unresolved send it was bound to. */
export const NOT_REPLACING_REFUSAL = 'this payment was not sent: it would have been paid from other coins than an earlier payment that the network has not shown, and both could then be mined'

/** Why a payment is refused when a node shows an earlier send whose coins are no longer listed: that payment is going on, and these coins are not free to pay again. */
export const ARRIVED_REFUSAL = 'an earlier payment from this address has now been shown by the network, so this payment was not made: the earlier one is going on, and its coins are not free to pay again'

/** Why a payment is not sent when another payment from the address was signed over one of its coins while its own signature was asked for. */
export const TAKEN_REFUSAL = 'this payment was not sent: another payment from this address was signed with the same coins while this one waited for your signature, and only one of them could be mined. Try it again once the other shows'

/** A send the ledger holds: the coins it spends, by the names the coin's Crypto gave them (none for a send nobody named them of), the address it was paid from, and its leg as it was when it was first held, which what became of it is read by. */
export interface HeldSend {
  readonly txid: string
  readonly from: string
  readonly outpoints: readonly string[]
  readonly leg: LegState
}

/**
 * What the ledger says of a transaction a node names as the spender of a coin: `proved` when it is a transaction the ledger knows that spends the coin and that a node showed (its leg is
 * confirming or done), `refused` when it is one the ledger knows that does not spend the coin, or that no node showed, or whose leg ended or was let go (never believed, whatever its
 * bytes carry: a send that was only tried may never be mined), `unknown` when it is none the ledger knows. The ledger is told of every Bitcoin send in the payments file at the start
 * of a launch, those that ended included.
 */
export type SpenderStanding = 'proved' | 'refused' | 'unknown'

export interface UnresolvedSends {
  /**
   * Notes where a Bitcoin leg is after a step. Its coins are held while a send of it was tried (`tried`) and it is `signed` or `broadcast`, was given up as one that may
   * still arrive, or was shown by a node after that and is not done yet; they are let go when it is done or ended otherwise. A step whose `signal` has aborted (the person
   * dismissed its payment, or the runner stopped) notes nothing: what it saw is no longer anyone's.
   */
  track: (state: LegState, tried: boolean, signal?: AbortSignal) => void
  /** Lets go of the send of a leg the person dismissed, or that was proved dead; `why` is logged when a held send was let go. */
  forget: (txid: string, why?: string) => void
  /** A mark of the signatures made so far, taken when a payment reads the sends it is built against. */
  mark: () => number
  /**
   * Notes the coins a signature spends, before the send is tried. False, noting nothing, when another payment from `from` signed over one of them and this one was not built
   * against it: since `since`, or signed earlier and not yet noted by `track`. `known` are the sends this one was built against.
   */
  claim: (from: string, txid: string, spends: readonly string[], since: number, known: readonly HeldSend[]) => boolean
  /** The sends held, with the coins each spends. */
  sends: () => readonly HeldSend[]
  /** What this launch's own record says of `txid` as the spender of `coin`. */
  spenderOf: (txid: string, coin: string) => SpenderStanding
  /** A short name for a send that a log line may carry: `send #n`, an index local to this launch, never its transaction id. */
  label: (txid: string) => string
}

interface Signed {
  readonly outpoints: readonly string[]
  /** Whether a node showed this transaction: its leg is confirming or done. False for a send that was only tried, and once the leg ended or was let go: such a transaction is not believed to have been mined. */
  shown: boolean
}

/**
 * Whether a node showed the transaction of a leg in this phase; a lockup whose refund is due or done was mined, and so was one that ended because a refund took its coins back (the
 * refund spends the lockup and a block holds it). A lockup that ended otherwise, or a send that was given up, was not shown.
 */
const shownBy = (state: LegState): boolean => state.phase === 'confirming' || state.phase === 'done' || state.phase === 'refund-pending' || state.phase === 'refunded' || (state.phase === 'failed' && state.ending === 'lockup-refunded')

/** Why a send that was held stops holding back the coins of a new payment, for the log: its leg reached one of these, and no id or coin is named. */
const letGoWords = (state: LegState): string => state.phase === 'done' ? 'it is done' : state.phase === 'failed' ? `it ended${state.ending === undefined ? '' : ` as ${state.ending}`}` : 'a node shows it'

export function createUnresolvedSends (log: (message: string) => void = (message) => { console.warn(message) }): UnresolvedSends {
  const held = new Map<string, HeldSend>()
  const own = new Map<string, Signed>()
  /** The payment each send belongs to: the one whose step first noted it, kept for good, so that a line about a send names it even when another payment's step notes it again or lets it go. */
  const owners = new Map<string, string>()
  /** The coins of each signature of this launch; `waiting` until `track` has noted its send. */
  const claims = new Map<string, { readonly from: string, readonly spends: readonly string[], readonly at: number, waiting: boolean }>()
  let signatures = 0
  const noted = (txid: string): void => { const claimed = claims.get(txid); if (claimed !== undefined) claimed.waiting = false }
  const label = createLabels('send')
  const letGo = (txid: string, why: string): void => { log(paymentLine(owners.get(txid), `${label(txid)} no longer holds back the coins of a new payment: ${why}`)) }
  return {
    track (state, tried, signal) {
      if (state.network !== 'bitcoin' || signal?.aborted === true) return
      const payment = currentPayment()
      if (payment !== undefined && !owners.has(state.txid)) owners.set(state.txid, payment)
      const outpoints = state.spends ?? []
      own.set(state.txid, { outpoints, shown: shownBy(state) })
      // A saved signature nothing has sent yet still holds its coins.
      if (state.phase !== 'signed' || tried) noted(state.txid)
      const open = ((state.phase === 'signed' || state.phase === 'broadcast') && tried) || isUnresolvedSend(state) || isLateArrival(state)
      if (!open) {
        if (held.delete(state.txid)) letGo(state.txid, letGoWords(state))
        return
      }
      if (!held.has(state.txid)) held.set(state.txid, { txid: state.txid, from: state.from, outpoints, leg: state })
    },
    mark: () => signatures,
    claim (from, txid, spends, since, known) {
      const taken = [...claims].some(([other, claimed]) => other !== txid && claimed.from === from && (claimed.waiting || claimed.at > since) && !known.some((send) => send.txid === other) && claimed.spends.some((coin) => spends.includes(coin)))
      if (taken) return false
      signatures += 1
      claims.set(txid, { from, spends, at: signatures, waiting: true })
      return true
    },
    forget (txid, why) {
      noted(txid)
      const signed = own.get(txid)
      if (signed !== undefined) signed.shown = false
      if (held.delete(txid) && why !== undefined) letGo(txid, why)
    },
    sends: () => [...held.values()],
    spenderOf (txid, coin) {
      const signed = own.get(txid)
      if (signed === undefined) return 'unknown'
      return signed.shown && signed.outpoints.includes(coin) ? 'proved' : 'refused'
    },
    label
  }
}
