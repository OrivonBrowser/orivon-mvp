// What the runner keeps reading for after a leg failed: a Bitcoin lockup whose swap is kept and watched, and a Bitcoin send that may still be mined, which holds back the
// coins of a new payment until the person dismisses it. Each is read at the start of the launch and every `WATCH_INTERVAL_MS` with no time limit, and a payment that was refused
// for one of them reads them at once. A payment that keeps one is never dropped to make room for another.
import { isUnresolvedSend, isWatchedLockup, WATCH_INTERVAL_MS } from './executors/executor.js'
import type { LegExecutor, LegState } from './executors/executor.js'
import type { StopReason, StoredLeg, StoredPayment } from './in-progress-model.js'
import { eventForWatchedPhase, stepWatched } from './leg-states.js'
import { isLatePaid } from './payments-view.js'

/** Whether the leg failed as a Bitcoin lockup that is kept and watched. */
export const isWatched = (stored: StoredLeg): boolean => stored.state === 'failed' && stored.held !== undefined && isWatchedLockup(stored.held)

/** Whether the leg failed as a Bitcoin send the network did not show, which may still be mined. */
export const isUnresolved = (stored: StoredLeg): boolean => stored.state === 'failed' && stored.held !== undefined && isUnresolvedSend(stored.held)

/** Whether the leg is kept and read again after it failed. */
export const isKept = (stored: StoredLeg): boolean => isWatched(stored) || isUnresolved(stored)

/** Whether the payment keeps a leg that is read again, or the record of one paid late: it stays in the file until the person dismisses it. */
export const keepsLeg = (payment: StoredPayment): boolean => payment.legs.some((stored) => isKept(stored) || isLatePaid(stored))

/** The reasons a payment ends with that only its record tells the person, so that it stays in the panel though nothing moved. */
const TOLD_BY_RECORD: ReadonlySet<StopReason> = new Set(['address-held', 'send-arrived', 'send-unresolved'])

/**
 * What stays of a payment that ended. Nothing, when it moved nothing or was paid. Its record, until the person dismisses it, when it stopped after funds moved or a
 * transaction was sent, when it ended for want of an address or for an earlier send from it, and when it was paid after the site was told it failed (`late`): the site may
 * ask again, and only the record tells the person it was paid.
 */
export function recordAfterEnd (payment: StoredPayment, paid: boolean): 'late' | 'kept' | 'none' {
  if (paid) return payment.legs.some(isLatePaid) ? 'late' : 'none'
  const moved = payment.legs.some((leg) => leg.held !== undefined || leg.state === 'done' || leg.sent !== undefined)
  const told = payment.legs.some((leg) => leg.state === 'failed' && leg.stop !== undefined && TOLD_BY_RECORD.has(leg.stop))
  return moved || told ? 'kept' : 'none'
}

/**
 * Tells each executor of what ended a leg that it must go on knowing at this launch: a payout (finished legs included), and a Bitcoin send that may still be mined, which holds
 * back the coins of a new payment. The report gets a line for each such send.
 */
export function adoptEnded (payments: readonly StoredPayment[], executorFor: (facilitatorId: string) => LegExecutor | undefined, log: (message: string) => void): void {
  for (const payment of payments) {
    for (const stored of payment.legs) {
      if (stored.held?.payout !== undefined || isUnresolved(stored)) executorFor(stored.leg.facilitator)?.adopt(stored.held as LegState)
      if (isUnresolved(stored)) log(`[payments] payment ${payment.id} holds a Bitcoin send that the network did not show for three days: it may still be mined, and a payment from the same address is built to spend its coins`)
    }
  }
}

/** A dismissed payment lets go of what it kept: a send that may still be mined no longer holds back the coins of a new payment, and a watched swap is no longer read. */
export function letGo (payment: StoredPayment, executorFor: (facilitatorId: string) => LegExecutor | undefined, log: (message: string) => void): void {
  for (const stored of payment.legs) {
    if (stored.held === undefined || !isKept(stored)) continue
    executorFor(stored.leg.facilitator)?.release?.(stored.held)
    log(`[payments] payment ${payment.id} was dismissed: ${isWatched(stored) ? 'the watch of its swap ends' : 'its Bitcoin send no longer holds back the coins of a new payment'}`)
  }
}

export interface SwapWatchContext {
  readonly executorFor: (facilitatorId: string) => LegExecutor | undefined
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
    const executor = stored === undefined ? undefined : context.executorFor(stored.leg.facilitator)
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
    // The person may have dismissed the payment while the chain was read.
    if (signal.aborted || payment === undefined || now === undefined || !isKept(now) || now.held !== held) return
    const event = eventForWatchedPhase(next.phase)
    if (event === undefined) {
      if (next.phase === 'failed' && next.ending !== held.ending) {
        if (context.commit({ ...payment, legs: payment.legs.map((leg, index) => index === at ? { ...leg, held: next } : leg) })) log(`[payments] payment ${id}: ${next.failure ?? 'the leg ended'}`)
      }
      return
    }
    const { stop: _stopped, ...rest } = now
    const reopened: StoredPayment = { ...payment, legs: payment.legs.map((leg, index) => index === at ? { ...rest, state: stepWatched(event), held: next, since: context.now() } : leg) }
    if (!context.commit(reopened)) { context.restore(payment); return }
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
