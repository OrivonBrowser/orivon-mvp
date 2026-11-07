// What the runner keeps reading for after a leg failed: a Bitcoin lockup whose swap is kept and watched, and a Bitcoin send that may still be mined, which holds back the
// coins of a new payment until the person dismisses it. Each is read at the start of the launch and every `WATCH_INTERVAL_MS` with no time limit, and a payment that was refused
// for one of them reads them at once. A payment that keeps one is never dropped to make room for another.
import { isUnresolvedSend, isWatchedLockup, UnresolvedSendError, WATCH_INTERVAL_MS } from './executors/executor.js'
import type { LegExecutor, LegState } from './executors/executor.js'
import type { StopReason, StoredLeg, StoredPayment } from './in-progress-model.js'
import { eventForWatchedPhase, isFinishedState, stepWatched } from './leg-states.js'
import { isLatePaid, isTriedSend } from './payments-view.js'

/** Whether a leg of the payment failed, or every leg is over: nothing more is done for it, and it stays only as a record. */
export const isEnded = (payment: StoredPayment): boolean => payment.legs.some((leg) => leg.state === 'failed') || payment.legs.every((leg) => isFinishedState(leg.state))

/** Whether the leg failed as a Bitcoin lockup that is kept and watched. */
export const isWatched = (stored: StoredLeg): boolean => stored.state === 'failed' && stored.held !== undefined && isWatchedLockup(stored.held)

/** Whether the leg failed as a Bitcoin send the network did not show, which may still be mined. */
export const isUnresolved = (stored: StoredLeg): boolean => stored.state === 'failed' && stored.held !== undefined && isUnresolvedSend(stored.held)

/** Whether the leg is kept and read again after it failed. */
export const isKept = (stored: StoredLeg): boolean => isWatched(stored) || isUnresolved(stored)

/** Whether the payment keeps a leg that is read again, or the record of one paid late: it stays in the file until the person dismisses it. */
export const keepsLeg = (payment: StoredPayment): boolean => payment.legs.some((stored) => isKept(stored) || isLatePaid(stored))

/** The reasons a payment ends with that only its record tells the person, so that it stays in the panel though nothing moved. */
const TOLD_BY_RECORD: ReadonlySet<StopReason> = new Set(['address-held', 'check-failed', 'fee-not-covered', 'send-arrived', 'send-unresolved'])

/** The reason a check refused a payment, for the log, with anything in it that looks like an id or an address left out: the report is sent to people who must not be able to trace a payment. */
export const refusalLine = (paymentId: string, error: unknown): string =>
  `[payments] payment ${paymentId}: a check refused it: ${(error instanceof Error ? error.message : 'no reason was given').replace(/\b(?:0x)?[0-9a-fA-F]{16,}\b|\b(?:bc1|tb1|bcrt1)[0-9a-z]{8,}\b/g, '(left out)')}`

/** What a refused leg ends as, with the reason in the log: an earlier send that may still be mined, or a check that failed. A refusal about the network fee is told by `feeStopOf`. */
export function refusedAs (error: unknown, paymentId: string, log: (message: string) => void): StopReason {
  if (error instanceof UnresolvedSendError) {
    log(`[payments] payment ${paymentId}: ${error.reason}`)
    return error.arrived ? 'send-arrived' : 'send-unresolved'
  }
  log(refusalLine(paymentId, error))
  return 'check-failed'
}

/**
 * The payment to drop from a full file to make room for a new one: an ended one that keeps no send or swap that is still read (its coins may still be mined or come back) and
 * that `spared` does not name (a record that is running, or that tells the person something). Undefined, with a line in the log, when there is none.
 */
export function roomFor (payments: readonly StoredPayment[], spared: (payment: StoredPayment) => boolean, log: (message: string) => void): StoredPayment | undefined {
  const room = payments.find((payment) => isEnded(payment) && !keepsLeg(payment) && !spared(payment))
  if (room === undefined) log(`[payments] a payment was not started: the file holds ${String(payments.length)} payments and none can be dropped to make room: each is running, was let go, keeps a send or a swap that is still read, or tells the person something`)
  else log(`[payments] payment ${room.id} was dropped from the file to make room for a new payment`)
  return room
}

/**
 * What stays of a payment that ended. Nothing, when it moved nothing or was paid. Its record, until the person dismisses it, when it stopped after funds moved or a
 * transaction was sent, when it ended for want of an address or for an earlier send from it, and when it was paid after the site was told it failed (`late`): the site may
 * ask again, and only the record tells the person it was paid. `silent` is a payment whose stop is told by the log alone: its reason does not keep a record.
 */
export function recordAfterEnd (payment: StoredPayment, paid: boolean, silent = false): 'late' | 'kept' | 'none' {
  if (paid) return payment.legs.some(isLatePaid) ? 'late' : 'none'
  const moved = payment.legs.some((leg) => leg.held !== undefined || leg.state === 'done' || leg.sent !== undefined)
  const told = !silent && payment.legs.some((leg) => leg.state === 'failed' && leg.stop !== undefined && TOLD_BY_RECORD.has(leg.stop))
  return moved || told ? 'kept' : 'none'
}

/**
 * Tells each executor of what ended a leg that it must go on knowing at this launch: a payout (finished legs included), and every Bitcoin send in the file, those that ended
 * included. A send that may still be mined holds back the coins of a new payment; one that ended is known so that a node's word that it spent a coin is not believed of a send that
 * was never shown. The report gets a line for each send that may still be mined.
 */
export function adoptEnded (payments: readonly StoredPayment[], executorFor: (facilitatorId: string, paymentId: string) => LegExecutor | undefined, log: (message: string) => void): void {
  for (const payment of payments) {
    for (const stored of payment.legs) {
      if (stored.held?.payout !== undefined || stored.held?.network === 'bitcoin') executorFor(stored.leg.facilitator, payment.id)?.adopt(stored.held)
      if (isUnresolved(stored)) log(`[payments] payment ${payment.id} holds a Bitcoin send that the network did not show for three days: it may still be mined, and a payment from the same address is built to spend its coins`)
    }
  }
}

/**
 * A dismissed payment lets go of what it kept: a send that may still be mined, or that was tried and that no node shows yet, no longer holds back the coins of a new payment, and
 * a watched swap is no longer read.
 */
export function letGo (payment: StoredPayment, executorFor: (facilitatorId: string, paymentId: string) => LegExecutor | undefined, log: (message: string) => void): void {
  for (const stored of payment.legs) {
    if (stored.held === undefined || !(isKept(stored) || isTriedSend(stored))) continue
    executorFor(stored.leg.facilitator, payment.id)?.release?.(stored.held, true)
    log(`[payments] payment ${payment.id} was dismissed: ${isWatched(stored) ? 'the watch of its swap ends' : 'its Bitcoin send no longer holds back the coins of a new payment'}`)
  }
}

/** What a step that outlasted the Dismiss of its payment found, for the log, since the payment is gone: a send a node shows, or a refund that is due. The step is let go either way. */
export function logOutlasted (paymentId: string, next: LegState, log: (message: string) => void): void {
  if (next.phase === 'confirming' || next.phase === 'done') log(`[payments] payment ${paymentId}: dismissed while a step found its send shown`)
  else if (next.phase === 'refund-pending') log(`[payments] payment ${paymentId}: dismissed while a step found its refund due`)
}

export interface SwapWatchContext {
  readonly executorFor: (facilitatorId: string, paymentId: string) => LegExecutor | undefined
  readonly now: () => number
  /** Calls `fire` after `ms` and returns what cancels it. */
  readonly after: (ms: number, fire: () => void) => () => void
  readonly log: (message: string) => void
  readonly signal: AbortSignal
  readonly payments: () => readonly StoredPayment[]
  /** Keeps the payment in memory and on disk; false when the disk refused. */
  readonly commit: (payment: StoredPayment) => boolean
  /** Puts back a payment a refused write was to change. */
  readonly restore: (payment: StoredPayment) => void
  readonly start: (id: string) => void
  readonly settle: (payment: StoredPayment) => void
}

export interface SwapWatch {
  /** Reads the chain now, and again every `WATCH_INTERVAL_MS`. */
  start: () => void
  /** Reads the chain now for the legs that are kept, unless a read is under way. */
  nudge: () => void
  stop: () => void
  /** The read that is under way, if any. */
  reading: () => Promise<void> | undefined
}

export function createSwapWatch (context: SwapWatchContext): SwapWatch {
  const { log, signal } = context
  let cancel: () => void = () => {}
  let under: Promise<void> | undefined

  const find = (id: string): StoredPayment | undefined => context.payments().find((payment) => payment.id === id)

  /** One read of the chain for a watched leg: it goes on to its refund, ends paid, or ends the watch with the words the executor gave. */
  async function watchLeg (id: string, at: number): Promise<void> {
    const stored = find(id)?.legs[at]
    const held = stored?.held
    const executor = stored === undefined ? undefined : context.executorFor(stored.leg.facilitator, id)
    if (stored === undefined || held === undefined || executor?.watch === undefined) return
    let next: LegState
    try {
      next = await executor.watch(held, signal)
    } catch (error) {
      if (!signal.aborted) log(`[payments] the watch of payment ${id} could not read the chain (${error instanceof Error ? error.message : String(error)})`)
      return
    }
    const payment = find(id)
    const now = payment?.legs[at]
    // The person may have dismissed the payment while the chain was read: what the read found is acted on by no one, so the log says it.
    if (payment === undefined && !signal.aborted && eventForWatchedPhase(next.phase) !== undefined) logOutlasted(id, next, log)
    if (signal.aborted || payment === undefined || now === undefined || !isKept(now) || now.held !== held) return
    const event = eventForWatchedPhase(next.phase)
    if (event === undefined) {
      if (next.phase === 'failed' && next.ending !== held.ending) {
        if (context.commit({ ...payment, legs: payment.legs.map((leg, index) => index === at ? { ...leg, held: next } : leg) })) {
          // The executor is told of what the chain showed, as it is of a leg at the start of a launch: a lockup a refund took back was mined, and the coins it spent are spent.
          executor.adopt(next)
          log(`[payments] payment ${id}: ${next.failure ?? 'the leg ended'}`)
        }
      }
      return
    }
    const { stop: _stopped, ...rest } = now
    const reopened: StoredPayment = { ...payment, legs: payment.legs.map((leg, index) => index === at ? { ...rest, state: stepWatched(event), held: next, since: context.now() } : leg) }
    if (!context.commit(reopened)) { context.restore(payment); return }
    // The reopened leg is told to the executor at once: a node shows the transaction of the lockup now, and a send that shares a coin with it can never be mined.
    executor.adopt(next)
    log(`[payments] payment ${id}: ${event === 'finished' ? 'the watch found the swap paid' : event === 'seen' ? 'a node now shows its Bitcoin transaction, which the site was told had failed, so the payment goes on' : 'the watch found the coins of the lockup on the chain, and their refund is due'}`)
    if (event === 'finished') context.settle(reopened)
    else context.start(id)
  }

  /** Reads the chain for every kept leg, one after the other. A read still under way is not started twice. */
  function read (): void {
    if (under !== undefined || signal.aborted) return
    under = (async () => {
      for (const payment of [...context.payments()]) {
        for (const [at, stored] of payment.legs.entries()) if (isKept(stored)) await watchLeg(payment.id, at)
      }
    })().catch((error: unknown) => { log(`[payments] the watch of the kept legs failed: ${String(error)}`) }).finally(() => { under = undefined })
  }

  function arm (): void {
    cancel()
    cancel = context.after(WATCH_INTERVAL_MS, () => { read(); arm() })
  }

  return { start: () => { read(); arm() }, nudge: read, stop: () => { cancel() }, reading: () => under }
}
