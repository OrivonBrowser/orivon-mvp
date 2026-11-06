// What the runner keeps reading for after a leg failed: a Bitcoin lockup whose swap is kept and watched, read at the start of the launch and every `WATCH_INTERVAL_MS`
// with no time limit, and a Bitcoin send that may still be mined, which holds back the coins of a new payment until the person dismisses it.
import { isUnresolvedSend, isWatchedLockup, WATCH_INTERVAL_MS } from './executors/executor.js'
import type { LegExecutor, LegState } from './executors/executor.js'
import type { StoredLeg, StoredPayment } from './in-progress-model.js'
import { eventForWatchedPhase, stepWatched } from './leg-states.js'

/** Whether the leg failed as a Bitcoin lockup that is kept and watched. */
export const isWatched = (stored: StoredLeg): boolean => stored.state === 'failed' && stored.held !== undefined && isWatchedLockup(stored.held)

/** Whether the leg failed as a Bitcoin send the network did not show, which may still be mined. */
export const isUnresolved = (stored: StoredLeg): boolean => stored.state === 'failed' && stored.held !== undefined && isUnresolvedSend(stored.held)

/**
 * Tells each executor of what ended a leg that it must go on knowing at this launch: a payout (finished legs included), and a Bitcoin send that may still be mined, which holds
 * back the coins of a new payment. The report gets a line for each such send.
 */
export function adoptEnded (payments: readonly StoredPayment[], executorFor: (facilitatorId: string) => LegExecutor | undefined, log: (message: string) => void): void {
  for (const payment of payments) {
    for (const stored of payment.legs) {
      if (stored.held?.payout !== undefined || isUnresolved(stored)) executorFor(stored.leg.facilitator)?.adopt(stored.held as LegState)
      if (isUnresolved(stored)) log(`[payments] payment ${payment.id} holds Bitcoin transaction ${stored.held?.txid ?? ''} that the network did not show for three days: it may still be mined, and a payment from the same address is built to spend its coins`)
    }
  }
}

/** A dismissed payment lets go of what it kept: a send that may still be mined no longer holds back the coins of a new payment, and a watched swap is no longer read. */
export function letGo (payment: StoredPayment, executorFor: (facilitatorId: string) => LegExecutor | undefined, log: (message: string) => void): void {
  for (const stored of payment.legs) {
    if (stored.held === undefined || !(isUnresolved(stored) || isWatched(stored))) continue
    executorFor(stored.leg.facilitator)?.release?.(stored.held)
    log(`[payments] payment ${payment.id} was dismissed: ${isWatched(stored) ? `the watch of the swap at ${stored.held.expected.to} ends` : `Bitcoin transaction ${stored.held.txid} no longer holds back the coins of a new payment`}`)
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
    if (signal.aborted || payment === undefined || now === undefined || !isWatched(now) || now.held !== held) return
    const event = eventForWatchedPhase(next.phase)
    if (event === undefined) {
      if (next.phase === 'failed' && next.failure !== held.failure) context.commit({ ...payment, legs: payment.legs.map((leg, index) => index === at ? { ...leg, held: next } : leg) })
      return
    }
    const { stop: _stopped, ...rest } = now
    const reopened: StoredPayment = { ...payment, legs: payment.legs.map((leg, index) => index === at ? { ...rest, state: stepWatched(event), held: next, since: context.now() } : leg) }
    if (!context.commit(reopened)) { context.restore(payment); return }
    log(`[payments] payment ${id}: the watch found ${event === 'finished' ? 'the swap paid' : 'the coins of the lockup on the chain, and their refund is due'}`)
    if (event === 'finished') context.settle(reopened)
    else context.start(id)
  }

  /** Reads the chain for every watched leg, one after the other. A read still under way is not started twice. */
  function read (): void {
    if (under !== undefined || signal.aborted) return
    under = (async () => {
      for (const payment of [...context.payments()]) {
        payment.legs.forEach((stored) => { if (isWatched(stored)) log(`[payments] payment ${payment.id} keeps watching the swap at ${stored.held?.expected.to ?? ''} (lockup ${stored.held?.txid ?? ''}): the coins are taken back if they appear`) })
        for (const [at, stored] of payment.legs.entries()) if (isWatched(stored)) await watchLeg(payment.id, at)
      }
    })().catch((error: unknown) => { log(`[payments] the watch of the kept swaps failed: ${String(error)}`) }).finally(() => { under = undefined })
  }

  function arm (): void {
    cancel()
    cancel = context.after(WATCH_INTERVAL_MS, () => { read(); arm() })
  }

  return { start: () => { read(); arm() }, stop: () => { cancel() }, reading: () => under }
}
