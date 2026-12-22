// Drives the legs of the payments the person confirmed while the browser runs, and takes them up again at the next launch. A payment is
// in `in-progress.json` from the moment its route is confirmed. Its legs run one after another: a leg waits for the one before it, and
// is asked for its signature only when its turn comes. The signed bytes of a leg are written to disk before the first send, so a restart
// can only send the same bytes again; a leg without them is asked again, and nothing is ever signed a second time for the same leg.
// The paying tab is a live tab of this launch only and is never written: after a restart, and whenever the tab is gone, a signature
// that is due is asked over the wallet's activity page.
import { randomBytes } from 'node:crypto'
import { storedPaymentOf, unrunnable } from './confirmed-payment.js'
import type { ConfirmedPayment } from './confirmed-payment.js'
import { AddressHeldError, confirmedLeg, LegError, RefundAccountError, UnresolvedSendError } from './executors/executor.js'
import { forPayment } from './executors/payment-scope.js'
import type { LegExecutor, LegState, Payer, PendingStep, SentStep } from './executors/executor.js'
import { isEnded, MAX_ACTIVE, MAX_PAYMENTS, readFile, fileText } from './in-progress-model.js'
import type { StopReason, StoredLeg, StoredPayment } from './in-progress-model.js'
import { openInProgressStore } from './in-progress-store.js'
import { eventForPhase, isFinishedState, step } from './leg-states.js'
import type { RunEvent, RunState } from './leg-states.js'
import { letGoBehind } from './payment-holds.js'
import { prepareLater, stopOfWaitingLeg } from './prepare-later.js'
import { paymentsViewOf } from './payments-view.js'
import type { FeeWait, ParkReason } from './payments-view.js'
import { afterFailedStart, onlyAddressHeld, repeatsOf, tellsThePerson } from './runner-attempts.js'
import { tellExecutors } from './runner-adopt.js'
import { feeStopOf } from './runner-fee-stop.js'
import { createDismiss } from './runner-dismiss.js'
import { createGiveUps } from './runner-give-up.js'
import { createSiteHolds } from './runner-site-holds.js'
import { createLapses } from './runner-lapse.js'
import { createFileNotes } from './runner-files.js'
import { pendingPayments, problemsOf } from './runner-problems.js'
import { afterMs, fireAt } from './deadline-timer.js'
import { createSwapWatch, keepsLeg, logOutlasted, recordAfterEnd, refusalLine, refusedAs, roomFor } from './runner-watch.js'
import type { BeginResult, PaymentRunner, RunnerDeps } from './runner-types.js'

export { confirmedPayment, isConfirmedPayment } from './confirmed-payment.js'
export type { ConfirmedPayment, PaymentPlan } from './confirmed-payment.js'
export type { Problem } from './runner-problems.js'
export type { BeginResult, PaymentRunner, RunnerDeps, SwapsFile } from './runner-types.js'

type Move = 'next' | 'poll' | 'retry' | 'parked'

const MAX_TRIES = 5

const SLOW_GRACE_MS = 600_000

const isPaid = (payment: StoredPayment): boolean => payment.legs.every((leg) => leg.state === 'done')

export function createPaymentRunner (deps: RunnerDeps): PaymentRunner {
  const inert = deps.privateSession
  const log = deps.log ?? ((message: string) => { console.warn(message) })
  const pollMs = deps.pollMs ?? 15_000
  const store = openInProgressStore({ ...(inert || deps.dir === undefined ? {} : { dir: deps.dir }), knownExecutors: deps.knownExecutors, ...(deps.carries === undefined ? {} : { carries: deps.carries }), now: deps.now, log, ...(deps.noteProblem === undefined ? {} : { noteProblem: deps.noteProblem }) })
  let payments: StoredPayment[] = inert ? [] : [...store.loaded.payments]
  const parked = new Map<string, ParkReason>()
  /** The payments whose current leg waits for an earlier payment from its address to go through, with the transaction that holds the address when the ledger said. */
  const addressWaits = new Map<string, string | undefined>()
  /** The Account a parked refund waits for, by payment id, when the swap kept its name. */
  const refundAccounts = new Map<string, string>()
  /** Why a payment parked for its network fee waits, and what ends a parked payment at its site's deadline, by payment id. */
  const feeWaits = new Map<string, FeeWait>()
  /** The payments that ended for a reason the log alone tells: no record of them stays when nothing moved. */
  const silent = new Set<string>()
  const slow = new Set<string>()
  const tabs = new Map<string, number>()
  const drivers = new Map<string, Promise<void>>()
  /** What stops the driver of one payment: the person dismissed it. A step still waiting on a node when that happens sends nothing more and notes nothing. */
  const halts = new Map<string, AbortController>()
  const outcomes = new Map<string, (outcome: 'paid' | 'failed') => void>()
  const finals = new Map<string, (txid: string | undefined) => void>()
  const proofs = new Map<string, (preimage: string | undefined) => void>()
  const listeners = new Set<() => void>()
  const aborter = new AbortController()

  const changed = (): void => {
    for (const listener of [...listeners]) try { listener() } catch (error) { log(`[payments] a listener failed: ${String(error)}`) }
  }
  const giveUps = createGiveUps({ holds: deps.holds, log, changed })
  const siteHolds = createSiteHolds(deps.holds, log, changed, deps.now, deps.after)
  const find = (id: string): StoredPayment | undefined => payments.find((payment) => payment.id === id)
  const files = createFileNotes(deps, store, inert, changed)
  const swapGone = (id: string): Move => files.swapKept(id) ? 'poll' : park(id, 'swap-not-found')
  const lapses = createLapses(deps, { find, parked, drivers, lapsed: (payment, at) => { end(payment, at, 'wait-lapsed'); settle(find(payment.id) as StoredPayment) } })
  /** The executor of a facilitator, answering as a step of payment `paymentId`: the lines it writes to the log name the payment. */
  const executorFor = (facilitatorId: string, paymentId: string): LegExecutor | undefined => { const executor = deps.executorFor(facilitatorId); return executor === undefined ? undefined : forPayment(executor, paymentId) }

  /** Keeps `next` in memory and on disk. False when the disk refused, or when the next start would not read `next` back (the file then keeps the payment as it was): the caller must not send what it was about to. */
  function commit (next: StoredPayment): boolean {
    payments = payments.map((payment) => payment.id === next.id ? next : payment)
    const written = store.write(payments)
    changed()
    return written && store.reads(next)
  }

  /** Puts back a payment that a refused write was to change, in memory only: what is not on disk must not be acted on at the next poll. */
  function restore (payment: StoredPayment): void {
    payments = payments.map((each) => each.id === payment.id ? payment : each)
    changed()
  }

  const withLeg = (payment: StoredPayment, at: number, change: Partial<StoredLeg>): StoredPayment => ({ ...payment, legs: payment.legs.map((leg, index) => index === at ? { ...leg, ...change } : leg) })
  const sentOf = (payment: StoredPayment, at: number): SentStep | undefined => (payment.legs[at] as StoredLeg).sent
  const withSent = (payment: StoredPayment, at: number, step: SentStep | undefined, pending?: PendingStep): StoredPayment => {
    const bare = { ...payment, legs: payment.legs.map((leg, index) => { if (index !== at) return leg; const { sent: _gone, pending: _mined, ...rest } = leg; return rest }) }
    return step === undefined ? bare : withLeg(bare, at, { sent: step, ...pending === undefined ? {} : { pending } })
  }

  function move (payment: StoredPayment, at: number, event: RunEvent, change: Partial<StoredLeg> = {}): StoredPayment {
    const stored = payment.legs[at] as StoredLeg
    const state = step(stored.state, event)
    return withLeg(payment, at, { ...change, state, since: deps.now() })
  }

  /** Ends the payment at this leg. */
  function end (payment: StoredPayment, at: number, reason: StopReason, event: RunEvent = 'broke'): Move {
    // A payment cut short after a transaction of its own went out leaves its record, and a report must show why it ended there.
    if (reason === 'interrupted' && sentOf(payment, at) !== undefined) log('[payments] a payment ended after a transaction it needs was sent, and was not begun again')
    commit(move(payment, at, event, { stop: reason }))
    return 'next'
  }

  function park (id: string, reason: ParkReason): Move {
    parked.set(id, reason)
    lapses.arm(id)
    changed()
    return 'parked'
  }

  /** Forgets what a payment was parked for: the park itself, the Account, swap copy and network fee it waited on, and the deadline that would have ended it. */
  const unpark = (id: string): void => { parked.delete(id); refundAccounts.delete(id); files.swapInCopy.delete(id); feeWaits.delete(id); lapses.disarm(id) }

  function remove (id: string): void {
    payments = payments.filter((payment) => payment.id !== id)
    unpark(id)
    giveUps.forget(id)
    siteHolds.forget(id)
    slow.delete(id)
    tabs.delete(id)
    store.write(payments)
    changed()
  }

  function settle (payment: StoredPayment): void {
    finals.get(payment.id)?.(isPaid(payment) ? payment.legs[payment.legs.length - 1]?.held?.txid : undefined)
    finals.delete(payment.id)
    proofs.get(payment.id)?.(isPaid(payment) ? payment.legs[payment.legs.length - 1]?.held?.preimage : undefined)
    proofs.delete(payment.id)
    outcomes.get(payment.id)?.(isPaid(payment) ? 'paid' : 'failed')
    outcomes.delete(payment.id)
    tabs.delete(payment.id)
    unpark(payment.id)
    addressWaits.delete(payment.id)
    giveUps.forget(payment.id)
    slow.delete(payment.id)
    const after = recordAfterEnd(payment, isPaid(payment), silent.delete(payment.id))
    if (after === 'late') log(`[payments] payment ${payment.id} was paid after the site was told it had failed: it stays in the panel until it is dismissed`)
    if (after === 'none') remove(payment.id)
    // The same payment asked again and refused again for the same reason leaves one record, the latest, so that retries cannot fill the list.
    else if (onlyAddressHeld(payment)) { payments = payments.filter((other) => !(other.id !== payment.id && isEnded(other) && repeatsOf(payment, other))); store.write(payments); changed() }
    else changed()
  }

  /** The place a signature is asked when no tab is: the wallet's page, naming the site that is paid. */
  const anchored = (payment: StoredPayment): Payer => ({ origin: payment.payer, background: true })

  const payerOf = (payment: StoredPayment): { readonly payer: Payer, readonly live: boolean } => {
    const sender = tabs.get(payment.id)
    const live = sender !== undefined && deps.tabIsLive(sender, payment.payer)
    return live ? { payer: { origin: payment.payer, sender }, live } : { payer: anchored(payment), live }
  }

  /** Funds that already moved stay in the person's wallet: a payment the site no longer accepts is ended, never signed late. */
  const pastDeadline = (payment: StoredPayment): boolean => payment.deadlineAt !== undefined && deps.now() >= payment.deadlineAt

  async function ready (payment: StoredPayment, at: number, signal: AbortSignal, tries: number): Promise<Move> {
    if (pastDeadline(payment)) return end(payment, at, 'deadline-passed')
    if (at > 0) {
      const prepared = await prepareLater(deps, payment, at, signal)
      if (!prepared.ok) {
        if (signal.aborted) return 'parked'
        if (prepared.retry && tries < MAX_TRIES) return 'retry'
        return end(payment, at, prepared.reason)
      }
      // A leg the next start would not read back is not asked: a signature given for it would be thrown away, and asked again at every launch.
      if (!commit(move(withLeg(payment, at, { leg: prepared.leg, prepared: prepared.prepared }), at, 'ask'))) return end(payment, at, 'check-failed')
      return 'next'
    }
    commit(move(payment, at, 'ask'))
    return 'next'
  }

  async function ask (waiting: StoredPayment, at: number, signal: AbortSignal, tries: number): Promise<Move> {
    let payment = waiting
    if (pastDeadline(waiting)) return end(waiting, at, 'deadline-passed')
    // A leg that sent a transaction of its own in an earlier run (the next launch of a later leg) is not begun again: its record says what was sent.
    if ((waiting.legs[at] as StoredLeg).sent !== undefined) return end(waiting, at, 'interrupted')
    if (at > 0) {
      // A leg that waited for its signature, over a closed sheet or a relaunch, meets the checks it met on the way out of `quoted` before it is asked.
      // A Lightning leg is never prepared twice (its swap and invoice are kept): its executor judges the kept swap.
      const kept = (waiting.legs[at] as StoredLeg).leg
      if (kept.expiresAt <= deps.now() && kept.mechanism !== 'lightning') {
        const again = await prepareLater(deps, waiting, at, signal)
        if (!again.ok) {
          if (signal.aborted) return 'parked'
          return again.retry && tries < MAX_TRIES ? 'retry' : end(waiting, at, again.reason)
        }
        payment = withLeg(waiting, at, { leg: again.leg, prepared: again.prepared })
        if (!commit(payment)) return end(waiting, at, 'check-failed')
      } else {
        const stopped = stopOfWaitingLeg(deps, waiting, at)
        if (stopped !== undefined) return end(waiting, at, stopped)
      }
    }
    const stored = payment.legs[at] as StoredLeg
    const executor = executorFor(stored.leg.facilitator, payment.id)
    if (executor === undefined || stored.prepared === undefined) return end(payment, at, 'no-executor')
    const where = payerOf(payment)
    // The first signature is asked on the tab that paid; with that tab gone, nothing has moved and the payment ends.
    if (at === 0 && !where.live) return end(payment, at, 'interrupted', 'broke')
    const { prepared } = stored
    // A sheet still open when the deadline passes is closed, so a leg is never signed after it.
    const limit = new AbortController()
    const stopRun = (): void => { limit.abort() }
    signal.addEventListener('abort', stopRun, { once: true })
    const cancelTimer = payment.deadlineAt === undefined ? undefined : fireAt(deps, payment.deadlineAt, stopRun)
    const onWait = (on: boolean, holder?: string): void => {
      if (on) addressWaits.set(payment.id, holder)
      else addressWaits.delete(payment.id)
      changed()
    }
    // What the leg sends ahead of its own is kept on the leg before it goes: a later attempt, or the end of this one, must not read as a leg that sent nothing.
    // The disk that refuses the record is told so, and the leg sends nothing.
    const onSent = (step: SentStep | undefined, pending?: PendingStep): boolean => {
      const kept = payment.legs[at] as StoredLeg
      if (kept.sent === step && kept.pending?.txid === pending?.txid) return true
      payment = withSent(payment, at, step, pending)
      return commit(payment)
    }
    const attempt = async (payer: Payer): Promise<LegState> => await executor.start(confirmedLeg({ leg: stored.leg, prepared, destination: stored.destination, payer, waiting: onWait, sent: onSent }), limit.signal)
    let held: LegState
    try {
      try {
        held = await attempt(where.payer)
      } catch (error) {
        // A later leg whose sheet on the tab closed with no answer (the page navigated, the tab left) is asked over the wallet's page at once: asked on the tab again, a page
        // that cancels the sheet could ask its own request ahead of it, and the leg would wait for the person's Ask again instead.
        if (at > 0 && where.live && !limit.signal.aborted && error instanceof LegError && error.kind === 'cancelled' && sentOf(payment, at) === undefined) held = await attempt(anchored(payment))
        else throw error
      }
    } catch (error) {
      if (pastDeadline(payment)) return end(payment, at, 'deadline-passed')
      if (signal.aborted) return 'parked'
      // The ledger already waited as long as it does for an earlier payment from this address to go through: asking again would only wait again, with the person told nothing.
      siteHolds.stopped(payment.id, error)
      if (error instanceof AddressHeldError) log(`[payments] a payment was not started: ${error.reason}`)
      // An earlier send from the address that may still be mined stopped this payment: the kept legs are read at once, so that a send the network now shows goes on.
      if (error instanceof UnresolvedSendError) watching.nudge()
      // A fee the address cannot cover, or one that cannot be read or is above what Orivon pays, is told as that, and the words an executor gave reach the log (and orivon://report).
      const fee = feeStopOf(error, payment, at)
      if (fee !== undefined) log(fee.log)
      const refusal = fee === undefined && error instanceof LegError && error.kind === 'refused' ? refusedAs(error, payment.id, log) : undefined
      const ended = afterFailedStart(error, { first: at === 0, sent: sentOf(payment, at), tries, maxTries: MAX_TRIES, ...fee === undefined ? {} : { fee }, ...refusal === undefined ? {} : { refusal } })
      if (ended.kind === 'retry') return 'retry'
      if (ended.kind === 'end') {
        if (ended.silent === true) silent.add(payment.id)
        return end(payment, at, ended.reason, ended.event)
      }
      if (ended.feeWait !== undefined) feeWaits.set(payment.id, ended.feeWait)
      return park(payment.id, ended.reason)
    } finally {
      cancelTimer?.()
      signal.removeEventListener('abort', stopRun)
    }
    if (eventForPhase('awaiting-signature', held.phase) !== 'signed') { executor.release?.(held); return end(payment, at, 'check-failed') }
    // The signed bytes are on disk before the first send; a disk that refuses them, or a state the next start would not read back, ends the leg with nothing sent.
    if (commit(move(payment, at, 'signed', { held }))) return 'next'
    executor.release?.(held)
    return end(payment, at, 'check-failed')
  }

  async function advance (waiting: StoredPayment, at: number, signal: AbortSignal): Promise<Move> {
    let payment = waiting
    const stored = payment.legs[at] as StoredLeg
    const executor = executorFor(stored.leg.facilitator, payment.id)
    let held = stored.held as LegState
    if (executor === undefined) return park(payment.id, 'no-executor')
    // Bytes signed and not yet sent are not sent once the site stopped accepting the payment: the executor says whether the network has them, and a leg it does not know is
    // ended with nothing moved. When it cannot say the leg waits, sending nothing.
    if (held.phase === 'signed' && pastDeadline(payment) && executor.abandon !== undefined) {
      const abandoned = await executor.abandon(held, signal).catch((): undefined => undefined)
      if (signal.aborted) return 'parked'
      if (abandoned === undefined) return 'poll'
      if (abandoned.phase === 'failed') {
        commit(move(payment, at, 'broke', { held: abandoned, stop: 'deadline-passed' }))
        return 'next'
      }
    }
    // A payment the person let go of while it waited behind a missing transaction is followed all the same, and told as let go if the network drops it.
    const wasLetGo = deps.holds?.holdOn(held.txid)?.letGo !== undefined
    // The intent to send is on disk before the first send of a Bitcoin leg is tried: a launch that finds a leg with an intent and no stamp of a send cannot tell that nothing left.
    if (held.network === 'bitcoin' && held.phase === 'signed' && held.intentAt === undefined) {
      held = { ...held, intentAt: deps.now() }
      const before = payment
      payment = withLeg(payment, at, { held })
      // A write the disk refused leaves nothing in memory either: the next poll meets a leg with no intent and asks again, and sends nothing until it is kept.
      if (!commit(payment)) { restore(before); return 'poll' }
    }
    let next: LegState
    try {
      next = await executor.advance(held, signal)
    } catch (error) {
      if (signal.aborted) return 'parked'
      if (error instanceof LegError && error.kind === 'refused') { log(refusalLine(payment.id, error)); executor.release?.(held); return end(payment, at, 'check-failed') }
      return error instanceof LegError && error.code === 'swap-not-found' ? swapGone(payment.id) : 'poll'
    }
    files.swapInCopy.delete(payment.id)
    // Dismissed while the node was asked: what the step saw is let go again, and nothing of it is kept or sent. A step that found its send shown, or its refund due, says so in the log. A dismissed payment is not let go of its address after the step: the Dismiss came first.
    if (find(payment.id) === undefined) { executor.release?.(next, true); logOutlasted(payment.id, next, log); return 'parked' }
    giveUps.afterStep(payment, next)
    const event = eventForPhase(stored.state, next.phase)
    if (event === undefined) {
      if (JSON.stringify(next) !== JSON.stringify(held)) commit(withLeg(payment, at, { held: next }))
      if (deps.now() - stored.since > stored.leg.duration.worst * 2000 + SLOW_GRACE_MS && !slow.has(payment.id)) { slow.add(payment.id); changed() }
      return 'poll'
    }
    slow.delete(payment.id)
    const failed = step(stored.state, event) === 'failed'
    if (failed) log(`[payments] payment ${payment.id}: a step failed: ${next.failure ?? 'no reason was given'}`)
    commit(move(payment, at, event, { held: next, ...(failed ? { stop: wasLetGo ? 'given-up' as const : 'network-failed' as const } : {}) }))
    return 'next'
  }

  async function refund (payment: StoredPayment, at: number, signal: AbortSignal, tries: number): Promise<Move> {
    const stored = payment.legs[at] as StoredLeg
    const executor = executorFor(stored.leg.facilitator, payment.id)
    if (executor?.refund === undefined) return park(payment.id, 'no-executor')
    let next: LegState
    try {
      next = await executor.refund(stored.held as LegState, payerOf(payment).payer, signal)
    } catch (error) {
      if (signal.aborted) return 'parked'
      // Only the Account the swap was made with can sign its refund: nothing is asked while another is main, and the person is told which one to make main.
      if (error instanceof RefundAccountError) {
        if (error.account === undefined) refundAccounts.delete(payment.id)
        else refundAccounts.set(payment.id, error.account)
        return park(payment.id, 'waiting-refund-account')
      }
      // Signed bytes are held: what is left is sending them again, which is no question to the person and goes on being tried.
      if ((stored.held as LegState).refundHex !== undefined && error instanceof LegError && error.kind === 'unavailable') return 'poll'
      // The executor says why it found no swap, so the file is not asked again (it may have been read since). Not readable now: the refund waits, is tried every poll, and the panel says why.
      if (error instanceof LegError && error.code === 'swaps-file-blocked') return 'poll'
      // The file is read and holds no such swap: the refund waits, or is parked, and is never taken for a refund that is due and only unanswered.
      if (error instanceof LegError && error.code === 'swap-not-found') return swapGone(payment.id)
      files.swapInCopy.delete(payment.id)
      // A refund the executor refused is due still: what it said reaches the log, for a report to read, since the panel names only that a check failed.
      if (error instanceof LegError && error.kind === 'refused') log(`[payments] a refund that is due was not signed: ${error.reason}`)
      // A wallet that could not be asked yet (a launch finds the Account still starting) is no answer of the person's: the refund is tried again as a first signature is, and waits for the person's Ask again only when the tries are used.
      if (!(error instanceof LegError && error.kind !== 'unavailable') && tries < MAX_TRIES) return 'retry'
      // A refund the person answered no, or closed, stays due: it is asked again at the next launch or from the panel, never in a loop here.
      return park(payment.id, error instanceof LegError && error.kind === 'refused' ? 'check-failed' : 'waiting-refund')
    }
    files.swapInCopy.delete(payment.id)
    const event = eventForPhase(stored.state, next.phase)
    if (event === undefined && next.phase === 'refund-pending' && next.refundHex !== undefined) {
      // Signed and sent, not yet in a block: kept as it is, so that a restart sends the same bytes and asks nothing.
      if (JSON.stringify(next) !== JSON.stringify(stored.held)) commit(withLeg(payment, at, { held: next }))
      return 'poll'
    }
    if (event === undefined) return park(payment.id, 'waiting-refund')
    commit(move(payment, at, event, { held: next }))
    return 'next'
  }

  async function stepLeg (payment: StoredPayment, at: number, signal: AbortSignal, tries: number): Promise<Move> {
    switch ((payment.legs[at] as StoredLeg).state) {
      case 'quoted': return await ready(payment, at, signal, tries)
      case 'awaiting-signature': return await ask(payment, at, signal, tries)
      case 'broadcast': case 'confirming': return await advance(payment, at, signal)
      case 'refund-pending': return await refund(payment, at, signal, tries)
      default: return 'next'
    }
  }

  async function drive (id: string): Promise<void> {
    const halt = new AbortController()
    halts.set(id, halt)
    const signal = AbortSignal.any([aborter.signal, halt.signal])
    let tries = 0
    while (!signal.aborted) {
      const payment = find(id)
      if (payment === undefined) return
      if (isEnded(payment)) { settle(payment); return }
      const at = payment.legs.findIndex((leg) => !isFinishedState(leg.state))
      const before = (payment.legs[at] as StoredLeg).state as RunState
      const next = await stepLeg(payment, at, signal, tries)
      if (next === 'parked') return
      tries = next === 'retry' ? tries + 1 : (find(id)?.legs[at]?.state === before ? tries : 0)
      if (next === 'poll' || next === 'retry') await deps.delay(next === 'retry' ? Math.min(pollMs * 2 ** tries, 120_000) : pollMs, signal)
    }
  }

  function start (id: string): void {
    if (drivers.has(id) || aborter.signal.aborted) return
    unpark(id)
    const running = drive(id).catch((error: unknown) => { log(`[payments] a payment could not go on: ${String(error)}`) }).finally(() => { drivers.delete(id); halts.delete(id); changed() })
    drivers.set(id, running)
  }

  const watching = createSwapWatch({
    executorFor,
    now: deps.now,
    after: deps.after ?? afterMs,
    log,
    signal: aborter.signal,
    payments: () => payments,
    commit,
    restore,
    start,
    settle
  })

  const dismiss = createDismiss({ payments: () => payments, unreadable: files.dismiss, store, giveUps, halts, executorFor, log, settle, remove })

  function begin (input: ConfirmedPayment): BeginResult {
    if (inert) return { ok: false, reason: 'private' }
    const unrunnableBecause = unrunnable(input, deps.executorFor)
    if (unrunnableBecause !== undefined) return { ok: false, reason: unrunnableBecause }
    const sender = input.payer.sender
    if (typeof sender !== 'number') return { ok: false, reason: 'invalid' }
    const finished = payments.filter((payment) => isEnded(payment))
    // A payment the person let go of waits for the chain, not for anyone here, and may wait for good: it counts toward the file's payments, not toward those running.
    if (payments.filter((payment) => !isEnded(payment) && letGoBehind(payment, deps.holds) === undefined).length >= MAX_ACTIVE) return { ok: false, reason: 'busy' }
    if (payments.length >= MAX_PAYMENTS) {
      // Room is made by dropping a record that tells the person nothing and that no run owns; a record that is sent, held or in flight is never dropped.
      const room = roomFor(payments, (payment) => drivers.has(payment.id) || tellsThePerson(payment), log)
      if (room === undefined) return finished.length > 0 && finished.every(keepsLeg) ? { ok: false, reason: 'busy', kept: true } : { ok: false, reason: 'full' }
      payments = payments.filter((payment) => payment !== room)
    }
    const now = deps.now()
    const id = randomBytes(8).toString('hex')
    const stored = storedPaymentOf(input, id, now)
    // A plan the next launch could not read is refused now, while the person is still at the sheet.
    if (readFile(fileText([stored]), deps.knownExecutors).payments.length !== 1) return { ok: false, reason: 'invalid' }
    payments = [...payments, stored]
    if (!store.write(payments)) {
      payments = payments.filter((payment) => payment.id !== id)
      return { ok: false, reason: 'unwritable' }
    }
    tabs.set(id, sender)
    const outcome = new Promise<'paid' | 'failed'>((resolve) => { outcomes.set(id, resolve) })
    const txid = new Promise<string | undefined>((resolve) => { finals.set(id, resolve) })
    const preimage = new Promise<string | undefined>((resolve) => { proofs.set(id, resolve) })
    changed()
    start(id)
    return { ok: true, id, outcome, txid, preimage }
  }

  function resume (): void {
    if (inert) return
    tellExecutors(payments, executorFor, log)
    for (const payment of [...payments]) {
      const first = payment.legs[0] as StoredLeg
      // A first signature that was never given is not asked for at a later launch (nothing has moved); one that sent an allowance first is ended and kept, saying so, and not signed late.
      if ((first.state === 'quoted' || first.state === 'awaiting-signature') && first.sent === undefined) { remove(payment.id); continue }
      if (first.state === 'quoted' || first.state === 'awaiting-signature') { end(payment, 0, 'interrupted'); settle(find(payment.id) as StoredPayment); continue }
      // A payment that ended in the run that stopped before it was settled is settled now: a paid one leaves no record.
      if (isEnded(payment)) { settle(payment); continue }
      for (const stored of payment.legs) if (stored.held !== undefined && !isFinishedState(stored.state)) executorFor(stored.leg.facilitator, payment.id)?.adopt(stored.held)
      start(payment.id)
    }
    changed()
    watching.start()
  }

  return {
    begin,
    resume,
    view: () => paymentsViewOf(payments, { parked, accounts: refundAccounts, waiting: addressWaits, heldBy: siteHolds.heldBy, requests: siteHolds.requests, letGoArmed: siteHolds.armed, feeWaits, now: deps.now(), ...deps.holds === undefined ? {} : { holds: deps.holds }, ...files.view(payments) }),
    askAgain (id) {
      if (inert || !parked.has(id) || drivers.has(id) || find(id) === undefined) return false
      start(id)
      // Told at once that it is asked for again: the panel stops offering the button, and the tab it is asked on is held again before the sheet comes.
      changed()
      return true
    },
    letGo: (id) => siteHolds.press(id, payments),
    dismiss,
    setAside: files.setAside,
    problems: () => problemsOf({ payments, parked, slow, ...files.problems(payments) }),
    pending: () => pendingPayments(payments, deps.heldSends?.() ?? new Set<string>()),
    onChange: (listener) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    settled: async () => { while (drivers.size > 0 || watching.reading() !== undefined) await Promise.all([...drivers.values(), ...(watching.reading() === undefined ? [] : [watching.reading()])]) },
    stop: () => { aborter.abort(); watching.stop(); lapses.cancelAll(); siteHolds.stop() }
  }
}
