// The one sender: it sends the bytes a leg holds, sends the same bytes again while no node shows them, and reads what became of them, whatever coin they are of. It never signs. Two kinds of leg end
// differently when no node shows them. A leg with a numbered place in the line of its address can be given up once the network refuses its bytes (or they may not be sent any more) and does not know them a grace after the last send:
// the next payment takes the same place, so at most one of the two is mined. A leg without one spends coins, and another node may have it still, so silence never ends it: it ends when a coin it
// spends is proved spent by another transaction, and is given up, as one that may still arrive, three days after a node last had it. A silence, a send of unknown outcome and a count that passed the
// leg's place are never a refusal and never an end.

import type { ChainPort, Seen } from './chain-port.js'
import { isShown } from './chain-port.js'
import type { Graces, LegState } from './executor.js'
import { endedAs, failed, isAbsorbing, isUnresolvedSend, NOT_SENT_FAILURE, sendRecorded, sentLately, stampSend } from './executor.js'
import { keyOfLeg } from './place-holds.js'
import type { PlaceLedger } from './place-ledger.js'
import type { UnresolvedSends } from './unresolved-sends.js'

/** How long a transaction without a place may stay unknown to the node, sent again each time, before the leg is given up as one that may still arrive: the mempool dropped it. */
export const MEMPOOL_GIVE_UP_MS = 72 * 3_600_000
/** How often a read that finds the transaction moves `seenAt`: a step that saw it a moment ago leaves the saved state as it is. */
export const SEEN_STEP_MS = 600_000

/** Why a deposit is given up once the time its facilitator gave for it has passed with nothing sent: it is never sent after it. */
export const DEPOSIT_LATE_FAILURE = 'the deposit was not sent in time, so it is never sent'

const DROPPED_FAILURE = 'the network dropped the payment'

export interface TransferDeps {
  readonly now: () => number
  /** What the grace after a send is measured on: a quit or a crash cuts a send off before its stamp is saved, and a clock can be stepped. */
  readonly graces: Graces
  readonly port: ChainPort
  /** The ledger of the numbered places the person's addresses are signed with. */
  readonly places: PlaceLedger
  /** The sends without a place that were tried and that no node shows. */
  readonly unresolved?: UnresolvedSends
  /** Whether a block's answer that no node checked is enough for this leg: a test network that is on. */
  readonly unproven?: (state: LegState) => boolean
}

export interface AdvanceOptions {
  readonly resend?: boolean
  /** `false` sends nothing, first or again: for a deposit past the time it may be sent. A leg never sent is then ended once no node knows it, and so is one with a place that was sent, a grace after. */
  readonly send?: boolean
}

const hasPlace = (state: LegState): state is LegState & { readonly nonce: number } => state.nonce !== undefined

/**
 * A leg the network will not carry: its place goes back to the ledger when it was the last one given out, so the next payment does not queue behind a gap. A leg the
 * person let go of ends its let-go with it, and the places of its leg signed before it go back with its own, the highest first.
 */
function dropped (places: PlaceLedger, state: LegState & { readonly nonce: number }, why: string): LegState {
  const key = keyOfLeg(state)
  const spoken = places.letGoPlaces(state.txid)
  if (spoken.length > 0) places.unhold(key, state.nonce, state.txid)
  const gone = spoken.length > 0 ? spoken : [state.nonce]
  for (const place of [...gone].sort((a, b) => b - a)) places.release(key, place)
  return failed(state, why)
}

/**
 * Whether a leg the network refuses and does not list may be called dropped. One the person let go of its address waits behind a place that is missing and may be queued where
 * the servers Orivon asks do not see it, so it is followed while the chain's count is below the lowest place it may be mined at: another transaction is ahead of it. Once the count
 * has reached that place it is first in line and the ordinary rule holds, with a last look at the network after the count, since a block can come between the reads.
 */
async function mayBeDropped (deps: TransferDeps, state: LegState, signal: AbortSignal): Promise<boolean> {
  if (deps.places.holdOn(state.txid)?.letGo === undefined) return true
  const count = await deps.port.next(state, signal)
  if (count === undefined || count < Math.min(...deps.places.letGoPlaces(state.txid))) return false
  const last = await deps.port.look(state, signal)
  return last !== undefined && !isShown(last)
}

/**
 * How many blocks must lie on a transaction that a node says is in a block, and that no node could check, for a transfer to be told as paid: two epochs of Ethereum, after which a block is
 * final. *Provisional*.
 */
export const UNCHECKED_DEPTH = 64

/**
 * What a block that has the transaction makes of the leg. One whose nodes can prove it (a leg with a place) is judged only on an answer that is proved, or on a test network. A plain transfer that
 * went through in a block too old for any node to check would otherwise hold its address for ever: it is paid once the block is `UNCHECKED_DEPTH` deep, and says that nobody checked it. A
 * facilitator's leg never is, and neither is told failed on such a word: the person would pay again.
 */
function judged (deps: TransferDeps, state: LegState, seen: Seen): LegState {
  const unchecked = hasPlace(state) && !seen.proven && deps.unproven?.(state) !== true
  if (unchecked && !(state.move !== undefined && seen.state === 'mined' && (seen.buried ?? 0) >= UNCHECKED_DEPTH)) return state
  if (seen.state === 'failed') return failed(state, seen.failure ?? 'the transaction was mined and did not go through')
  // The block shows the signed amount reach the payee: it is what the next leg of a route may spend.
  return { ...state, phase: 'done', delivered: state.expected.amount, ...(unchecked ? { unchecked: true as const } : {}) }
}

/**
 * A send without a place that was tried and that no node shows. Another node may have it and a block may take it, so it is never ended as unsent for the node's silence: it is ended only when a coin
 * it spends is spent by another transaction that blocks hold, and otherwise it waits, sent again by the steps that resend it. Three days after the later of its last send and the last time a read
 * found it, it is given up with words that say it may still arrive. Inside the grace of a send it waits whatever the coins say.
 */
function unshown (deps: Pick<TransferDeps, 'now' | 'graces'>, state: LegState, seen: Seen): LegState {
  if (sentLately(state, deps.graces)) return state
  if (seen.state === 'replaced') return endedAs(state, 'superseded')
  const last = Math.max(state.broadcastAt ?? state.signedAt, state.seenAt ?? 0)
  return deps.now() - last > MEMPOOL_GIVE_UP_MS ? endedAs(state, 'may-arrive') : state
}

/** What a look that no send of this step went before makes of a leg a node shows. */
function shown (deps: TransferDeps, state: LegState, seen: Seen): LegState {
  if (seen.state !== 'known') return judged(deps, state, seen)
  if (hasPlace(state)) return state
  // The three days a node may stay without the transaction count from the last time a read found it, moved at most once in SEEN_STEP_MS so that a poll every few seconds does not write the file each time.
  const now = deps.now()
  return { ...state, phase: 'confirming', ...(state.seenAt === undefined || now - state.seenAt >= SEEN_STEP_MS ? { seenAt: now } : {}) }
}

/**
 * One step of a held leg. `resend: false` leaves a transaction the node does not know unsent, for a leg that must not lock coins any more. A `signal` that has aborted (the person dismissed the
 * payment, or the runner stopped) sends nothing, first or again, and the leg is handed back as it was.
 */
export async function advanceTransfer (deps: TransferDeps, state: LegState, signal: AbortSignal, options: AdvanceOptions = {}): Promise<LegState> {
  if (isAbsorbing(state.phase) || signal.aborted) return state
  let current = state
  // Whether a send was made in this step, taken or of unknown outcome: the same bytes are not sent again in it, and the leg is not called dropped in it.
  let tried = false
  let unsent = false
  let seen: Seen | undefined
  if (current.phase === 'signed' && options.send !== false) {
    const sent = await deps.port.send(current, signal)
    // Bytes the browser handed to nobody are no send: nothing is stamped, so the time an earlier send of them is waited on still runs out, and the next step sends them.
    if (sent === 'unsent' && hasPlace(current)) return current
    if (sent === 'unsent') unsent = true
    else if (sent !== 'refused') {
      // A send that timed out, was cut off by the quit, or that nobody answered may have been taken: it counts as tried. The leg stays signed and stamped, and what became of it is read at once (a
      // first send that was mined is paid), so that neither a refusal of the next send nor a node that does not list the bytes yet ends it as never sent until a grace has passed.
      tried = true
      current = { ...stampSend(deps.graces, current), ...(sent === 'sent' ? { phase: 'broadcast' as const } : {}) }
    } else {
      // A refusal, from a router that relays to nodes of its own, does not say the bytes did not leave: for a leg that spends coins the first answer is a send tried, stamped once, so that the coins
      // are held and the leg is waited on like any send that is not shown. Answers after it stamp nothing, or the three days would never run out.
      if (!hasPlace(current) && !sendRecorded(current, deps.graces)) current = stampSend(deps.graces, current)
      // The network may already hold these very bytes (a restart between the send and the save), and a node may not show a pending transaction yet: a look that fails, or finds nothing, is waited out.
      seen = await deps.port.look(current, signal)
      if (seen === undefined) return current
      if (!isShown(seen)) return !hasPlace(current) ? unshown(deps, current, seen) : sentLately(current, deps.graces) ? current : dropped(deps.places, current, 'the network did not accept the payment')
      current = { ...current, phase: 'broadcast', broadcastAt: current.broadcastAt ?? deps.now() }
    }
  }
  seen ??= await deps.port.look(current, signal)
  // A read that outlasted a Dismiss goes no further: the same bytes are not sent again for a payment the person let go.
  if (signal.aborted) return current
  // What cannot be read says nothing of the bytes and ends nothing. Those of a leg with a place are sent again: no other transaction can be mined beside them, whatever became of the first send.
  if (seen === undefined) {
    if (tried || unsent || !hasPlace(current) || options.resend === false || options.send === false) return current
    const again = await deps.port.send(current, signal)
    return again === 'sent' || again === 'unknown' ? stampSend(deps.graces, current) : current
  }
  // One that may not be sent again is given the grace from the last time a node showed it too: no send of it will follow a node that did not list it for a moment.
  if (isShown(seen) && options.send === false && hasPlace(current)) deps.graces.sends.set(current.txid, deps.graces.monotonic())
  if (isShown(seen)) return shown(deps, options.send === false && hasPlace(current) && current.phase === 'signed' ? { ...current, phase: 'broadcast' } : current, seen)
  if (options.send === false && current.phase === 'signed' && !sendRecorded(current, deps.graces) && !sentLately(current, deps.graces)) {
    return hasPlace(current) ? dropped(deps.places, current, DEPOSIT_LATE_FAILURE) : failed(current, DEPOSIT_LATE_FAILURE)
  }
  // Past its time the network is not asked to take the bytes again, so no refusal can come: a leg with a place that no node shows a grace after it was sent is dropped without one.
  if (options.send === false && hasPlace(current) && !sentLately(current, deps.graces) && await mayBeDropped(deps, current, signal)) return dropped(deps.places, current, DROPPED_FAILURE)
  if (!tried && !unsent && options.resend !== false && options.send !== false) {
    // The same bytes again, before any end and never a new signature: a node that forgot the transaction takes it back, and one that knows it says so. A resend that was taken, or that may have been,
    // is a send recorded: the three days and the grace count from it, and the leg is not called dropped in the step that made it.
    const again = await deps.port.send(current, signal)
    if (again === 'sent' || again === 'unknown') return stampSend(deps.graces, current)
    // Bytes the network refuses again, long after the last send it took or may have taken and still unknown: another transaction took the place.
    if (again === 'refused' && hasPlace(current) && !sentLately(current, deps.graces)) {
      const after = await deps.port.look(current, signal)
      if (after !== undefined && !isShown(after) && await mayBeDropped(deps, current, signal)) return dropped(deps.places, current, DROPPED_FAILURE)
    }
  }
  return tried || hasPlace(current) ? current : unshown(deps, current, seen)
}

/** A leg signed and never sent: given up, its place handed back, when no node knows the bytes; as it is when one does or when a send of a leg without a place was tried (it goes on, and ends only when a coin it spends is spent elsewhere); undefined when that cannot be read. */
export async function abandonTransfer (deps: TransferDeps, state: LegState, signal: AbortSignal): Promise<LegState | undefined> {
  if (state.phase !== 'signed') return state
  // A send that timed out or a restart between a send and its save leaves the leg signed while the network may still be about to show it: inside the grace it waits.
  if (sentLately(state, deps.graces)) return undefined
  const seen = await deps.port.look(state, signal)
  if (seen === undefined) return undefined
  if (isShown(seen)) return state
  if (hasPlace(state)) return dropped(deps.places, state, NOT_SENT_FAILURE)
  if (!sendRecorded(state, deps.graces)) return failed(state, NOT_SENT_FAILURE)
  return seen.state === 'replaced' ? endedAs(state, 'superseded') : state
}

/**
 * One read of a send that was given up as one that may still arrive, with no limit of time: the leg goes on as confirming once a node shows it, so that its own steps carry it to the
 * end, and it ends as unable to be mined when a coin it spends is spent by a transaction that is proved to be the person's and that blocks hold. Otherwise it is left as it is.
 */
export async function watchTransfer (deps: TransferDeps, state: LegState, signal: AbortSignal): Promise<LegState> {
  if (!isUnresolvedSend(state)) return state
  const seen = await deps.port.look(state, signal)
  if (seen === undefined) return state
  if (isShown(seen)) {
    const { failure: _words, ending: _end, ...open } = state
    return { ...open, phase: 'confirming', seenAt: deps.now(), arrivedLate: true }
  }
  if (seen.state !== 'replaced') return state
  deps.unresolved?.forget(state.txid, 'a coin it spends was spent by a payment of yours that blocks hold')
  return endedAs(state, 'superseded')
}

/** Takes back the place of a leg a restart found open, so that no payment made before it is in a block shares it. */
export function adoptPlace (places: PlaceLedger, state: LegState): void {
  if (hasPlace(state) && !isAbsorbing(state.phase)) places.take(keyOfLeg(state), state.nonce)
}
