// Drives the legs of the payments the person confirmed while the browser runs, and takes them up again at the next launch. A payment is
// in `in-progress.json` from the moment its route is confirmed. Its legs run one after another: a leg waits for the one before it, and
// is asked for its signature only when its turn comes. The signed bytes of a leg are written to disk before the first send, so a restart
// can only send the same bytes again; a leg without them is asked again, and nothing is ever signed a second time for the same leg.
// The paying tab is a live tab of this launch only and is never written: after a restart, and whenever the tab is gone, a signature
// that is due is asked over the wallet's activity page.
import { randomBytes } from 'node:crypto'
import type { Facilitator } from '../../payments/facilitator.js'
import type { PaymentRules, RuleContext } from '../../payments/rules.js'
import { isConfirmedPayment } from './confirmed-payment.js'
import type { ConfirmedPayment } from './confirmed-payment.js'
import { AddressHeldError, confirmedLeg, isUnresolvedSend, isWatchedLockup, LegError, RefundAccountError, WATCH_INTERVAL_MS } from './executors/executor.js'
import type { LegExecutor, LegState, Payer, SentStep } from './executors/executor.js'
import { MAX_ACTIVE, MAX_PAYMENTS, readFile, fileText } from './in-progress-model.js'
import type { StopReason, StoredLeg, StoredPayment } from './in-progress-model.js'
import { openInProgressStore } from './in-progress-store.js'
import { eventForPhase, eventForWatchedPhase, isFinishedState, step, stepWatched } from './leg-states.js'
import type { RunEvent, RunState } from './leg-states.js'
import { prepareLater, stopOfWaitingLeg } from './prepare-later.js'
import { paymentsViewOf } from './payments-view.js'
import { problemsOf } from './runner-problems.js'
import type { Problem } from './runner-problems.js'
import type { PaymentsView } from '../wallet/wallet-popover-view.js'

export { confirmedPayment, isConfirmedPayment } from './confirmed-payment.js'
export type { ConfirmedPayment, PaymentPlan } from './confirmed-payment.js'
export type { Problem } from './runner-problems.js'

export type BeginResult =
  | { readonly ok: true, readonly id: string, readonly outcome: Promise<'paid' | 'failed'>, /** The transaction id of the last leg once the payment ended, for the receipt a page reads; undefined when it did not end paid. */ readonly txid: Promise<string | undefined>, /** The preimage the last leg ended with when it paid a Lightning invoice, for the receipt of that payment; undefined otherwise. */ readonly preimage: Promise<string | undefined> }
  | { readonly ok: false, readonly reason: 'private' | 'busy' | 'not-confirmed' | 'invalid' | 'no-executor' | 'unwritable' }

export interface RunnerDeps {
  /** `<userData>/payments`; left out, nothing is kept. */
  readonly dir?: string
  readonly privateSession: boolean
  readonly executorFor: (facilitatorId: string) => LegExecutor | undefined
  readonly knownExecutors: ReadonlySet<string>
  readonly facilitatorFor: (facilitatorId: string, origin: string) => Facilitator | undefined
  readonly rules: () => PaymentRules
  readonly ruleContext: (unit: StoredPayment['unit']) => RuleContext
  /** Whether the tab with this web contents id is alive and its page is still on `origin`. */
  readonly tabIsLive: (sender: number, origin: string) => boolean
  readonly now: () => number
  readonly delay: (ms: number, signal: AbortSignal) => Promise<void>
  readonly pollMs?: number
  /** Calls `fire` after `ms` and returns what cancels it; left out, a timer. */
  readonly after?: (ms: number, fire: () => void) => () => void
  readonly log?: (message: string) => void
}

export interface PaymentRunner {
  begin: (payment: ConfirmedPayment) => BeginResult
  /** At launch, once a window exists: takes up what the file holds. */
  resume: () => void
  view: () => PaymentsView
  askAgain: (id: string) => boolean
  dismiss: (id: string) => boolean
  problems: () => readonly Problem[]
  onChange: (listener: () => void) => () => void
  /** Settles when no payment has anything to do until the person or the clock moves. For tests. */
  settled: () => Promise<void>
  stop: () => void
}

type Move = 'next' | 'poll' | 'retry' | 'parked'

const MAX_TRIES = 5
const SLOW_GRACE_MS = 600_000

/** The longest delay a timer counts: a longer one is clamped to a millisecond and fires at once. */
const MAX_TIMER_MS = 2_147_483_647

const afterMs = (ms: number, fire: () => void): (() => void) => {
  const timer = setTimeout(fire, ms)
  timer.unref()
  return () => { clearTimeout(timer) }
}

const isEnded = (payment: StoredPayment): boolean => payment.legs.some((leg) => leg.state === 'failed') || payment.legs.every((leg) => isFinishedState(leg.state))
const isPaid = (payment: StoredPayment): boolean => payment.legs.every((leg) => leg.state === 'done')

export function createPaymentRunner (deps: RunnerDeps): PaymentRunner {
  const inert = deps.privateSession
  const log = deps.log ?? ((message: string) => { console.warn(message) })
  const pollMs = deps.pollMs ?? 15_000
  const store = openInProgressStore({ ...(inert || deps.dir === undefined ? {} : { dir: deps.dir }), knownExecutors: deps.knownExecutors, now: deps.now, log })
  let payments: StoredPayment[] = inert ? [] : [...store.loaded.payments]
  const unreadable: string[] = inert ? [] : [...store.loaded.unreadable, ...(store.loaded.whole ? ['the whole file'] : [])]
  const unreadableSince = deps.now()
  const parked = new Map<string, StopReason>()
  /** The payments whose current leg waits for an earlier payment from its address to be sent. */
  const addressWaits = new Set<string>()
  /** The Account a parked refund waits for, by payment id, when the swap kept its name. */
  const refundAccounts = new Map<string, string>()
  const slow = new Set<string>()
  const tabs = new Map<string, number>()
  const drivers = new Map<string, Promise<void>>()
  const outcomes = new Map<string, (outcome: 'paid' | 'failed') => void>()
  const finals = new Map<string, (txid: string | undefined) => void>()
  const proofs = new Map<string, (preimage: string | undefined) => void>()
  const listeners = new Set<() => void>()
  const aborter = new AbortController()
  /** What cancels the timer of the next read of the watched swaps, and the read that is under way. */
  let cancelWatch: () => void = () => {}
  let reading: Promise<void> | undefined

  const changed = (): void => {
    for (const listener of [...listeners]) {
      try { listener() } catch (error) { log(`[payments] a listener failed: ${String(error)}`) }
    }
  }
  const find = (id: string): StoredPayment | undefined => payments.find((payment) => payment.id === id)

  /** Keeps `next` in memory and on disk. False when the disk refused: the caller must not send what it was about to. */
  function commit (next: StoredPayment): boolean {
    payments = payments.map((payment) => payment.id === next.id ? next : payment)
    const written = store.write(payments, unreadable)
    changed()
    return written
  }

  const withLeg = (payment: StoredPayment, at: number, change: Partial<StoredLeg>): StoredPayment => ({ ...payment, legs: payment.legs.map((leg, index) => index === at ? { ...leg, ...change } : leg) })

  function move (payment: StoredPayment, at: number, event: RunEvent, change: Partial<StoredLeg> = {}): StoredPayment {
    const stored = payment.legs[at] as StoredLeg
    const state = step(stored.state, event)
    return withLeg(payment, at, { ...change, state, since: deps.now() })
  }

  /** Ends the payment at this leg. */
  function end (payment: StoredPayment, at: number, reason: StopReason, event: RunEvent = 'broke'): Move {
    commit(move(payment, at, event, { stop: reason }))
    return 'next'
  }

  function park (id: string, reason: StopReason): Move {
    parked.set(id, reason)
    changed()
    return 'parked'
  }

  function remove (id: string): void {
    payments = payments.filter((payment) => payment.id !== id)
    parked.delete(id)
    refundAccounts.delete(id)
    slow.delete(id)
    tabs.delete(id)
    store.write(payments, unreadable)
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
    parked.delete(payment.id)
    addressWaits.delete(payment.id)
    refundAccounts.delete(payment.id)
    slow.delete(payment.id)
    // A payment that moved nothing and a payment that was paid leave no record; one that stopped after funds moved or a transaction was sent stays until the person
    // dismisses it, and so does one that ended for want of an address, which nothing else tells the person.
    const moved = payment.legs.some((leg) => leg.held !== undefined || leg.state === 'done' || leg.sent !== undefined)
    const told = payment.legs.some((leg) => leg.state === 'failed' && leg.stop === 'address-held')
    if (isPaid(payment) || (!moved && !told)) remove(payment.id)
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

  /** Calls `fire` at `deadlineAt` by the clock, in turns a timer can count; a timer that wakes before then is armed again. Returns what cancels it. */
  function fireAt (deadlineAt: number, fire: () => void): () => void {
    let cancelled = false
    let cancelTimer: () => void = () => {}
    const arm = (): void => {
      cancelTimer = (deps.after ?? afterMs)(Math.min(MAX_TIMER_MS, Math.max(0, deadlineAt - deps.now())), () => {
        if (cancelled) return
        if (deps.now() >= deadlineAt) fire()
        else arm()
      })
    }
    arm()
    return () => { cancelled = true; cancelTimer() }
  }

  async function ready (payment: StoredPayment, at: number, signal: AbortSignal, tries: number): Promise<Move> {
    if (pastDeadline(payment)) return end(payment, at, 'deadline-passed')
    if (at > 0) {
      const prepared = await prepareLater(deps, payment, at, signal)
      if (!prepared.ok) {
        if (signal.aborted) return 'parked'
        if (prepared.retry && tries < MAX_TRIES) return 'retry'
        return end(payment, at, prepared.reason)
      }
      commit(move(withLeg(payment, at, { leg: prepared.leg, prepared: prepared.prepared }), at, 'ask'))
      return 'next'
    }
    commit(move(payment, at, 'ask'))
    return 'next'
  }

  async function ask (waiting: StoredPayment, at: number, signal: AbortSignal, tries: number): Promise<Move> {
    let payment = waiting
    if (pastDeadline(waiting)) return end(waiting, at, 'deadline-passed')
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
        commit(payment)
      } else {
        const stopped = stopOfWaitingLeg(deps, waiting, at)
        if (stopped !== undefined) return end(waiting, at, stopped)
      }
    }
    const stored = payment.legs[at] as StoredLeg
    const executor = deps.executorFor(stored.leg.facilitator)
    if (executor === undefined || stored.prepared === undefined) return end(payment, at, 'no-executor')
    const where = payerOf(payment)
    // The first signature is asked on the tab that paid; with that tab gone, nothing has moved and the payment ends.
    if (at === 0 && !where.live) return end(payment, at, 'interrupted', 'broke')
    const { prepared } = stored
    // A sheet still open when the deadline passes is closed, so a leg is never signed after it.
    const limit = new AbortController()
    const stopRun = (): void => { limit.abort() }
    signal.addEventListener('abort', stopRun, { once: true })
    const cancelTimer = payment.deadlineAt === undefined ? undefined : fireAt(payment.deadlineAt, stopRun)
    const onWait = (on: boolean): void => {
      if (on) addressWaits.add(payment.id)
      else addressWaits.delete(payment.id)
      changed()
    }
    // A transaction the leg sends ahead of its own is kept on the leg at once: a later attempt, or the end of this one, must not read as a leg that sent nothing.
    const onSent = (step: SentStep): void => {
      if ((payment.legs[at] as StoredLeg).sent !== undefined) return
      payment = withLeg(payment, at, { sent: step })
      commit(payment)
    }
    const attempt = async (payer: Payer): Promise<LegState> => await executor.start(confirmedLeg({ leg: stored.leg, prepared, destination: stored.destination, payer, waiting: onWait, sent: onSent }), limit.signal)
    let held: LegState
    try {
      try {
        held = await attempt(where.payer)
      } catch (error) {
        // A later leg whose sheet on the tab closed with no answer (the page navigated, the tab left) is asked over the wallet's page at once: asked on the tab again, a page
        // that cancels the sheet could ask its own request ahead of it, and the leg would wait for the person's Ask again instead.
        if (at > 0 && where.live && !limit.signal.aborted && error instanceof LegError && error.kind === 'cancelled') held = await attempt(anchored(payment))
        else throw error
      }
    } catch (error) {
      if (pastDeadline(payment)) return end(payment, at, 'deadline-passed')
      if (signal.aborted) return 'parked'
      // The ledger already waited as long as it does for an earlier payment from this address to be sent: asking again would only wait again, with the person told nothing.
      if (error instanceof AddressHeldError) {
        log(`[payments] a payment was not started: ${error.reason}`)
        return at === 0 ? end(payment, at, 'address-held') : park(payment.id, 'address-held')
      }
      switch (error instanceof LegError ? error.kind : 'unavailable') {
        case 'declined': return end(payment, at, 'rejected', 'rejected')
        case 'refused': return end(payment, at, 'check-failed')
        case 'cancelled': return at === 0 ? end(payment, at, 'interrupted') : park(payment.id, 'waiting-signature')
        case 'unavailable': return tries < MAX_TRIES ? 'retry' : at === 0 ? end(payment, at, 'network-failed') : park(payment.id, 'waiting-signature')
      }
    } finally {
      cancelTimer?.()
      signal.removeEventListener('abort', stopRun)
    }
    if (eventForPhase('awaiting-signature', held.phase) !== 'signed') { executor.release?.(held); return end(payment, at, 'check-failed') }
    const next = move(payment, at, 'signed', { held })
    // The signed bytes are on disk before the first send; a disk that refuses them ends the leg with nothing sent.
    if (!commit(next)) { executor.release?.(held); return end(payment, at, 'check-failed') }
    return 'next'
  }

  async function advance (payment: StoredPayment, at: number, signal: AbortSignal): Promise<Move> {
    const stored = payment.legs[at] as StoredLeg
    const executor = deps.executorFor(stored.leg.facilitator)
    const held = stored.held as LegState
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
    let next: LegState
    try {
      next = await executor.advance(held, signal)
    } catch (error) {
      if (signal.aborted) return 'parked'
      if (error instanceof LegError && error.kind === 'refused') { executor.release?.(held); return end(payment, at, 'check-failed') }
      return 'poll'
    }
    const event = eventForPhase(stored.state, next.phase)
    if (event === undefined) {
      if (JSON.stringify(next) !== JSON.stringify(held)) commit(withLeg(payment, at, { held: next }))
      if (deps.now() - stored.since > stored.leg.duration.worst * 2000 + SLOW_GRACE_MS && !slow.has(payment.id)) { slow.add(payment.id); changed() }
      return 'poll'
    }
    slow.delete(payment.id)
    const failed = step(stored.state, event) === 'failed'
    commit(move(payment, at, event, { held: next, ...(failed ? { stop: 'network-failed' as const } : {}) }))
    return 'next'
  }

  async function refund (payment: StoredPayment, at: number, signal: AbortSignal): Promise<Move> {
    const stored = payment.legs[at] as StoredLeg
    const executor = deps.executorFor(stored.leg.facilitator)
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
      // A refund the person answered no, or closed, stays due: it is asked again at the next launch or from the panel, never in a loop here.
      return park(payment.id, error instanceof LegError && error.kind === 'refused' ? 'check-failed' : 'waiting-refund')
    }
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
      case 'refund-pending': return await refund(payment, at, signal)
      default: return 'next'
    }
  }

  async function drive (id: string): Promise<void> {
    const { signal } = aborter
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
    parked.delete(id)
    refundAccounts.delete(id)
    const running = drive(id).catch((error: unknown) => { log(`[payments] a payment could not go on: ${String(error)}`) }).finally(() => { drivers.delete(id); changed() })
    drivers.set(id, running)
  }

  /** Whether the leg failed as a Bitcoin lockup that is kept and watched. */
  const isWatched = (stored: StoredLeg): boolean => stored.state === 'failed' && stored.held !== undefined && isWatchedLockup(stored.held)

  /** Whether the leg failed as a Bitcoin send the network did not show, which may still be mined. */
  const isUnresolved = (stored: StoredLeg): boolean => stored.state === 'failed' && stored.held !== undefined && isUnresolvedSend(stored.held)

  /** One read of the chain for a watched leg: it goes on to its refund, ends paid, or ends the watch with the words the executor gave. */
  async function watchLeg (id: string, at: number, signal: AbortSignal): Promise<void> {
    const stored = find(id)?.legs[at]
    const held = stored?.held
    const executor = stored === undefined ? undefined : deps.executorFor(stored.leg.facilitator)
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
      if (next.phase === 'failed' && next.failure !== held.failure) commit(withLeg(payment, at, { held: next }))
      return
    }
    const { stop: _stopped, ...rest } = now
    const reopened: StoredPayment = { ...payment, legs: payment.legs.map((leg, index) => index === at ? { ...rest, state: stepWatched(event), held: next, since: deps.now() } : leg) }
    if (!commit(reopened)) {
      payments = payments.map((each) => each.id === id ? payment : each)
      changed()
      return
    }
    log(`[payments] payment ${id}: the watch found ${event === 'finished' ? 'the swap paid' : 'the coins of the lockup on the chain, and their refund is due'}`)
    if (event === 'finished') settle(reopened)
    else start(id)
  }

  /** Reads the chain for every watched leg, one after the other. A read still under way is not started twice. */
  function watchSwaps (): void {
    if (reading !== undefined || aborter.signal.aborted) return
    const { signal } = aborter
    reading = (async () => {
      for (const payment of [...payments]) {
        payment.legs.forEach((stored, at) => { if (isWatched(stored)) log(`[payments] payment ${payment.id} keeps watching the swap at ${stored.held?.expected.to ?? ''} (lockup ${stored.held?.txid ?? ''}): the coins are taken back if they appear`) })
        for (const [at, stored] of payment.legs.entries()) if (isWatched(stored)) await watchLeg(payment.id, at, signal)
      }
    })().catch((error: unknown) => { log(`[payments] the watch of the kept swaps failed: ${String(error)}`) }).finally(() => { reading = undefined })
  }

  function armWatch (): void {
    cancelWatch()
    cancelWatch = (deps.after ?? afterMs)(WATCH_INTERVAL_MS, () => { watchSwaps(); armWatch() })
  }

  function begin (input: ConfirmedPayment): BeginResult {
    if (inert) return { ok: false, reason: 'private' }
    if (!isConfirmedPayment(input)) return { ok: false, reason: 'not-confirmed' }
    const { legs, details, first, payer } = input
    if (legs.length < 1 || legs.length > 3 || details.length !== legs.length || payer.sender === undefined) return { ok: false, reason: 'invalid' }
    if (legs.some((leg) => deps.executorFor(leg.facilitator) === undefined)) return { ok: false, reason: 'no-executor' }
    const finished = payments.filter((payment) => isEnded(payment))
    if (payments.length - finished.length >= MAX_ACTIVE) return { ok: false, reason: 'busy' }
    if (payments.length >= MAX_PAYMENTS) payments = payments.filter((payment) => payment !== finished[0])
    const now = deps.now()
    const id = randomBytes(8).toString('hex')
    const stored: StoredPayment = {
      id,
      payer: payer.origin,
      unit: input.unit,
      amount: input.amount,
      waived: input.waived,
      createdAt: now,
      ...(input.deadlineAt === undefined ? {} : { deadlineAt: input.deadlineAt }),
      legs: legs.map((leg, at): StoredLeg => ({ leg, destination: (details[at] as { destination: string }).destination, ...(details[at]?.refund === undefined ? {} : { refund: details[at]?.refund as string }), ...(at === 0 ? { prepared: first } : {}), state: 'quoted', since: now }))
    }
    // A plan the next launch could not read is refused now, while the person is still at the sheet.
    if (readFile(fileText([stored], []), deps.knownExecutors).payments.length !== 1) return { ok: false, reason: 'invalid' }
    payments = [...payments, stored]
    if (!store.write(payments, unreadable)) {
      payments = payments.filter((payment) => payment.id !== id)
      return { ok: false, reason: 'unwritable' }
    }
    tabs.set(id, payer.sender)
    const outcome = new Promise<'paid' | 'failed'>((resolve) => { outcomes.set(id, resolve) })
    const txid = new Promise<string | undefined>((resolve) => { finals.set(id, resolve) })
    const preimage = new Promise<string | undefined>((resolve) => { proofs.set(id, resolve) })
    changed()
    start(id)
    return { ok: true, id, outcome, txid, preimage }
  }

  function resume (): void {
    if (inert) return
    // A payout that ended a leg stays that leg's: every executor is told of each before any leg is carried on, finished legs included.
    for (const payment of payments) {
      for (const stored of payment.legs) {
        if (stored.held?.payout !== undefined || isUnresolved(stored)) deps.executorFor(stored.leg.facilitator)?.adopt(stored.held as LegState)
        if (isUnresolved(stored)) log(`[payments] payment ${payment.id} holds Bitcoin transaction ${stored.held?.txid ?? ''} that the network did not show for three days: it may still be mined, and a payment from the same address is built to spend its coins`)
      }
    }
    for (const payment of [...payments]) {
      const first = payment.legs[0] as StoredLeg
      // A first signature that was never given is not asked for at a later launch: nothing has moved.
      if ((first.state === 'quoted' || first.state === 'awaiting-signature') && first.sent === undefined) { remove(payment.id); continue }
      // One that sent an allowance before it was signed is ended and kept, saying so; it is not signed late.
      if (first.state === 'quoted' || first.state === 'awaiting-signature') { end(payment, 0, 'interrupted'); settle(find(payment.id) as StoredPayment); continue }
      // A payment that ended in the run that stopped before it was settled is settled now: a paid one leaves no record.
      if (isEnded(payment)) { settle(payment); continue }
      for (const stored of payment.legs) if (stored.held !== undefined && !isFinishedState(stored.state)) deps.executorFor(stored.leg.facilitator)?.adopt(stored.held)
      start(payment.id)
    }
    changed()
    watchSwaps()
    armWatch()
  }

  const problems = (): readonly Problem[] => problemsOf({ payments, parked, slow, unreadable, unreadableSince })

  return {
    begin,
    resume,
    view: () => paymentsViewOf(payments, { parked, unreadable, accounts: refundAccounts, waiting: addressWaits }),
    askAgain (id) {
      if (inert || !parked.has(id) || drivers.has(id) || find(id) === undefined) return false
      start(id)
      return true
    },
    dismiss (id) {
      const unread = /^unreadable-(\d+)$/.exec(id)
      if (unread !== null) {
        const at = Number(unread[1])
        if (at >= unreadable.length) return false
        unreadable.splice(at, 1)
        store.write(payments, unreadable)
        changed()
        return true
      }
      const payment = find(id)
      if (payment === undefined || !isEnded(payment)) return false
      // A send that may still be mined holds back the coins of a new payment, and a watched swap is read for: both end here.
      for (const stored of payment.legs) {
        if (stored.held === undefined || !(isUnresolved(stored) || isWatched(stored))) continue
        deps.executorFor(stored.leg.facilitator)?.release?.(stored.held)
        log(`[payments] payment ${id} was dismissed: ${isWatched(stored) ? `the watch of the swap at ${stored.held.expected.to} ends` : `Bitcoin transaction ${stored.held.txid} no longer holds back the coins of a new payment`}`)
      }
      remove(id)
      return true
    },
    problems,
    onChange: (listener) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    settled: async () => { while (drivers.size > 0 || reading !== undefined) await Promise.all([...drivers.values(), ...(reading === undefined ? [] : [reading])]) },
    stop: () => { aborter.abort(); cancelWatch() }
  }
}

