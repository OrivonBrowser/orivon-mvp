// The payment sheet: the routes of an ask, ranked, on the tab that asked, and the route the person pays handed to the runner. Everything the
// sheet shows and every answer it gives is decided here, from routes this file holds; the sheet's page names a row by an id and presses.
//   - A forged answer is ignored: the control accepts a press only for the row main selected and has not dimmed, and a dimmed row is selectable
//     only after `Pay without the rule this once`, which is its own message, logged before the rows are ranked again.
//   - Pay means the payment on screen: another row, the rules set aside and a quote that changed at Pay each draw the sheet again, and the
//     guard counts from that draw. A price read at Pay that differs from the one shown (a fee, an amount, a contract, the order) is not paid.
//   - Pay is no signature: each leg's sheet is its own, asked by the runner with the facts of its bytes. The tab is held for the payment
//     from here to the last leg's signature, so no other sheet of the page can slip in between and be confirmed as the next step.
import type { PaymentReceipt } from '../../contracts/index.js'
import { BITCOIN_ASSET, BITCOIN_CODE, ETHEREUM_CODE, LIGHTNING, NATIVE_SYMBOL } from '../../payments/assets.js'
import { changesOnPrepare, legAsPrepared } from '../../payments/facilitator.js'
import type { PreparedLeg } from '../../payments/facilitator.js'
import type { RankedRoute } from '../../payments/rank.js'
import type { RuleKind } from '../../payments/rules.js'
import type { AssetRef, FeeShortfall, Leg, Route, Unpriced } from '../../payments/types.js'
import { sameAsset } from '../../payments/types.js'
import type { ScoreLevel } from '../../trust/website-level.js'
import type { Confirmation, PaymentHold } from '../shell/confirm-sheet/ask-confirmation.js'
import type { ConfirmSpec } from '../shell/confirm-sheet/confirm-spec.js'
import type { PaymentBody, PaymentControl, PaymentFrame } from '../shell/confirm-sheet/payment-body.js'
import type { ShellWindow } from '../shell/window-registry.js'
import { ownSendPayer } from '../wallet/own-send-origin.js'
import type { Payer } from './executors/executor.js'
import type { OfferAccept, PayOffer } from './pay-offer.js'
import type { PaymentEnd, PaymentSheet, PaymentSheetInput, PaymentSheetResult } from './pay-sheet.js'
import { earlierPayments } from './earlier-payments.js'
import type { EarlierPayments } from './earlier-payments.js'
import type { PendingPayment } from './pending-payments.js'
import { specOf } from './ask-payment-spec.js'
import { ownSendServices } from './own-send-sheet.js'
import { planRoutes, rankPlanned, sameSheet } from './payment-plan.js'
import type { PlanServices } from './payment-plan.js'
import { coinWords, feeShortWords, payingAddressWords, priceWords, routeView, ruleLine, stepWords, UNPRICED_LOG, unpricedWords, waivedWords } from './payment-routes.js'
import { laterFeeRise } from './fee-recheck.js'
import { isAddressWait } from './payments-view.js'
import type { RouteWords } from './payment-routes.js'
import { confirmedPayment } from './runner.js'
import type { BeginResult, PaymentRunner } from './runner.js'

/** A quote that runs out within this long of Pay is read again before the route is prepared. */
export const REFRESH_MARGIN_MS = 30_000

export const NO_ROUTE_WORDS = 'No route meets your rules.'
export const NOTHING_TO_PAY_WORDS = 'Nothing you hold can pay this right now.'
/** What a send from the wallet page says when no facilitator that only transfers is on: nothing is wrong with what the person holds. */
export const NOTHING_CARRIES_WORDS = 'Nothing that can send this is turned on. Turn a direct transfer on in Integrations.'
export const NOT_READY_WORDS = 'Payments are not ready yet. Nothing was sent.'
export const PRICE_CHANGED_WORDS = 'The price changed while you decided. Check the rows, then pay.'
export const AMOUNTS_CHANGED_WORDS = 'The amounts changed when the payment was prepared. Check the row, then pay.'
export const NOT_PREPARED_WORDS = 'Orivon could not prepare this payment. Nothing was sent.'
export const FEE_ROSE_WORDS = 'The network fee of a later step rose while you decided, so the rows are read again. Check them, then pay. Nothing was sent.'
export const NOT_STARTED_WORDS = 'Orivon could not start this payment. Nothing was sent.'
export const FULL_WORDS = 'Orivon keeps as many payments as it can and has no room for this one. Nothing was sent. Dismiss a payment that stopped in the payments in progress, or wait for one that is still going to end, then pay again.'
export const BUSY_WORDS = 'Orivon is already running as many payments at once as it can. Nothing was sent. Wait for one to finish, then pay again.'
/** Why a payment does not start when every payment in the file keeps a send or a swap that Orivon still reads the chain for: none can be dropped to make room. */
export const KEPT_FULL_WORDS = 'Orivon is keeping too many stopped payments that it still reads the chain for, and none can be dropped to make room. Dismiss one in the Payments panel, then try again. Nothing was sent.'
export const TOO_LATE_WORDS = 'No route can finish before the deadline the site set.'
export const DEADLINE_PASSED_WORDS = 'The deadline the site set for this payment has passed. Nothing was sent.'

/** What the sheet reaches of the shell: the tab a page is in, the sheets, the hold on the tab and whether the page is still there. */
export interface PaymentShell {
  readonly findTab: (tab: unknown) => { readonly window: ShellWindow, readonly tabId: string, readonly sender: number } | null
  readonly open: (window: ShellWindow, tabId: string, spec: ConfirmSpec, options: { readonly signal?: AbortSignal, readonly payment?: PaymentControl }) => Confirmation
  readonly hold: (window: ShellWindow, tabId: string, options: { readonly stepWords: () => string | undefined }) => PaymentHold | undefined
  /** Whether the tab's top frame is still on `origin`. */
  readonly stillOn: (tab: unknown, origin: string) => boolean
}

export interface AskPaymentDeps {
  readonly plan: () => PlanServices | undefined
  readonly runner: () => PaymentRunner | undefined
  readonly shell: PaymentShell
  /** The address the person's own wallet takes a leg's output at, for a leg that a later one follows. */
  readonly ownAddress: (asset: AssetRef, payer: Payer, signal: AbortSignal) => Promise<string | undefined>
  /** The Web3 Score of the page that asked, for the sheet's frame. */
  readonly siteScore: (tab: unknown, origin: string) => Promise<{ readonly level: ScoreLevel | null, readonly provider?: string }>
  readonly facilitatorName: (facilitatorId: string) => string
  /** The Account that pays, named as the person sees it. */
  /** The Account that pays from a route's first coin. */
  readonly account: (code: string) => Promise<string | undefined>
  /** The earlier payments whose Bitcoin transaction the network has not shown, which the sheet names when one is to the same payee or for the same site, or is what the new payment is built on. */
  readonly pending: () => readonly PendingPayment[]
  readonly log?: ((message: string) => void) | undefined
}

const CLOSED: PaymentSheetResult = { kind: 'closed' }

const joined = (...parts: readonly (string | undefined)[]): string | undefined => {
  const kept = parts.filter((part): part is string => part !== undefined)
  return kept.length === 0 ? undefined : kept.join(' ')
}

/** What the sheet says when the person has not been told something else: why nothing is offered or nothing is selected, and always which ways were left out for the network fee. */
function noticeOf (session: Pick<Session, 'ranked' | 'selected' | 'feeShort' | 'unpriced' | 'paying'>, late: boolean): string | undefined {
  const paying = payingAddressWords(session.paying)
  // Said beside every word that holdings fall short: what an Ethereum way to pay holds is the paying address's alone.
  const short = session.feeShort.some((entry) => entry.asset.code === ETHEREUM_CODE || entry.feeAsset.code === ETHEREUM_CODE) ? paying : undefined
  if (session.ranked.length === 0) {
    if (late) return joined(TOO_LATE_WORDS, feeShortWords(session.feeShort, true), short)
    const reasons = joined(feeShortWords(session.feeShort, false), unpricedWords(session.unpriced))
    return reasons === undefined ? joined(NOTHING_TO_PAY_WORDS, paying) : joined(reasons, short)
  }
  return joined(session.selected === undefined ? NO_ROUTE_WORDS : undefined, feeShortWords(session.feeShort, true), short)
}

/** Where a line goes when the sheet was given no log: the browser's own output, which orivon://report reads. */
const warn = (message: string): void => { console.warn(message) }

/** The icons of a last leg that has been asked, or that will not be asked for a signature again: from here the tab is free. */
const PAST_SIGNATURE: ReadonlySet<string> = new Set(['sending', 'confirming', 'done', 'failed', 'refund', 'refunded'])

/** The accept that pays a route: the one in the asset the last leg delivers, or the one with an invoice for a Lightning leg. */
function acceptOf (route: Route, offer: PayOffer): OfferAccept | undefined {
  const last = route.legs[route.legs.length - 1]
  if (last === undefined) return undefined
  if (last.to.code === 'LN_0_1') return offer.accepts.find((accept) => accept.lightning !== undefined)
  return offer.accepts.find((accept) => sameAsset(accept.asset, last.to))
}

/**
 * Whether the route finishes before the site stops accepting the payment; a route that would end after it is never offered. A route of one
 * leg is held to the time it is expected to take. A route with a later leg is held to its worst case, because the first leg has moved the
 * funds by the time the next is refused for the deadline, and a node that understates the time would widen that for any deadline.
 */
const finishesBefore = (route: Route, deadlineAt: number | undefined, now: number): boolean =>
  deadlineAt === undefined || now + (route.legs.length > 1 ? route.duration.worst : route.duration.expected) * 1000 < deadlineAt

const destinationOf = (accept: OfferAccept, route: Route): string => route.legs[route.legs.length - 1]?.to.code === 'LN_0_1' ? accept.lightning ?? accept.to : accept.to

/** What the sheet is drawn from. `selected` and `chosen` are planner ids; the page only ever sees `ids`. */
interface Session {
  routes: readonly Route[]
  /** The assets held back for the network fee alone, which the sheet says are not offered. */
  feeShort: readonly FeeShortfall[]
  /** Why other ways to pay were left out though the person holds enough: the fee could not be read, or the payee cannot be reached by several steps. */
  unpriced: readonly Unpriced[]
  /** The address every Ethereum payment is paid from, once a notice that holdings fall short needed it. */
  paying: string | undefined
  waived: readonly RuleKind[]
  ranked: readonly RankedRoute[]
  selected: string | undefined
  chosen: string | undefined
  notice: string | undefined
}

/** The ids the page is told, one per planner id and issued only for rows that were sent: an id main never issued names nothing. */
function createIds (): { readonly of: (plannerId: string) => string, readonly named: (sheetId: string) => string | undefined } {
  const issued = new Map<string, string>()
  return {
    of: (plannerId) => {
      const known = issued.get(plannerId)
      if (known !== undefined) return known
      const made = `r${String(issued.size + 1)}`
      issued.set(plannerId, made)
      return made
    },
    named: (sheetId) => [...issued].find(([, id]) => id === sheetId)?.[0]
  }
}

const payableRow = (entry: RankedRoute): boolean => entry.verdict.broken.length === 0

/** The rows the sheet lists: the routes the planner kept that an accept of the page can be paid by and that finish before its deadline. */
function rankedRows (services: PlanServices, input: PaymentSheetInput, session: Session): readonly RankedRoute[] {
  const now = services.now()
  return rankPlanned(services, input.origin, input.ask, session.routes, session.waived).filter((entry) => acceptOf(entry.route, input.offer) !== undefined && finishesBefore(entry.route, input.offer.deadlineAt, now))
}

/** The row the accepting button pays: the one named, when it can still be paid, else the first that can. */
function selectRow (session: Session, prefer: string | undefined): void {
  const kept = prefer === undefined ? undefined : session.ranked.find((entry) => entry.route.id === prefer && payableRow(entry))
  session.selected = (kept ?? session.ranked.find(payableRow))?.route.id
}

/** One show of the sheet: the frame it is drawn from and the answers its page may give. */
const decimalsIn = (services: PlanServices): RouteWords['decimalsOf'] => (asset) => services.supportedAssets().find((supported) => sameAsset(supported.asset, asset))?.decimals

function createControl (deps: AskPaymentDeps, services: PlanServices, input: PaymentSheetInput, session: Session, ids: ReturnType<typeof createIds>, account: (code: string) => string | undefined, bitcoinFrom: string | undefined): PaymentControl {
  const { origin, offer, ask } = input
  const log = deps.log ?? warn
  const source = services.rules()
  const words = (): RouteWords => ({
    facilitatorName: deps.facilitatorName,
    decimalsOf: decimalsIn(services),
    rule: source.ruleContext(ask.unit),
    account
  })
  const rowOf = (sheetId: string): RankedRoute | undefined => {
    const plannerId = ids.named(sheetId)
    return plannerId === undefined ? undefined : session.ranked.find((entry) => entry.route.id === plannerId)
  }
  const pending = deps.pending()
  const addresses = offer.accepts.flatMap((accept) => accept.lightning === undefined ? [accept.to] : [accept.to, accept.lightning])
  /** What is said of the earlier payments that matter to the route selected now. */
  const earlierOf = (): EarlierPayments => {
    if (pending.length === 0) return { lines: [], warns: false }
    const route = session.ranked.find((entry) => entry.route.id === session.selected)?.route
    return earlierPayments(pending, { origin, addresses, bitcoin: route === undefined ? undefined : { spends: route.legs.some((leg) => leg.from.code === BITCOIN_CODE), from: bitcoinFrom } })
  }
  const body = (earlier: EarlierPayments): PaymentBody => {
    const rules = source.rules()
    return {
      kind: 'payment',
      amount: priceWords(offer.amount.value, offer.amount.unit),
      rule: ruleLine(rules, session.ranked.map((entry) => entry.route), deps.facilitatorName),
      routes: session.ranked.map((entry, at) => routeView(entry.route, entry.verdict, at, ids.of(entry.route.id), { address: destinationOf(acceptOf(entry.route, offer) as OfferAccept, entry.route) }, rules, words())),
      selected: session.selected === undefined ? undefined : ids.of(session.selected),
      notice: session.notice ?? noticeOf(session, session.routes.some((route) => !finishesBefore(route, offer.deadlineAt, services.now()))),
      canWaive: session.waived.length === 0 && session.ranked.some((entry) => !payableRow(entry)),
      waived: session.waived.length > 0,
      setAside: session.waived.length === 0 ? undefined : waivedWords(rules, session.ranked.map((entry) => entry.route), session.waived, deps.facilitatorName),
      earlier: earlier.lines
    }
  }
  return {
    frame: (): PaymentFrame => {
      const at = session.ranked.findIndex((entry) => entry.route.id === session.selected)
      const score = at === -1 ? undefined : session.ranked[at]?.route.score
      const earlier = earlierOf()
      return {
        body: body(earlier),
        confirmLabel: at === -1 ? 'Pay' : `Pay with ${String(at + 1)}`,
        // The Unprotected mark is red, and a red sheet takes the two presses a high risk takes: the same rule as for a rule set aside, and for an earlier payment that may still arrive.
        risk: session.waived.length > 0 || input.unprotected || earlier.warns ? 'high' : 'medium',
        operationScore: typeof score === 'number' ? { level: score as ScoreLevel } : 'not rated'
      }
    },
    select: (sheetId) => {
      const entry = rowOf(sheetId)
      if (entry === undefined || !payableRow(entry) || entry.route.id === session.selected) return false
      session.selected = entry.route.id
      return true
    },
    waive: () => {
      if (session.waived.length > 0) return false
      const kinds = [...new Set(session.ranked.find((entry) => !payableRow(entry))?.verdict.broken ?? [])]
      if (kinds.length === 0) return false
      // The message is its own, and it is logged before the rows are ranked again. The person's rules themselves are never changed.
      log(`[pay] ${origin} is paid with a rule set aside once: ${kinds.join(', ')}`)
      session.waived = kinds
      session.ranked = rankedRows(services, input, session)
      session.notice = undefined
      selectRow(session, undefined)
      return true
    },
    payable: (sheetId) => {
      const entry = rowOf(sheetId)
      return entry !== undefined && entry.route.id === session.selected && payableRow(entry)
    },
    pay: (sheetId) => { session.chosen = ids.named(sheetId) }
  }
}

type PayOutcome =
  | { readonly kind: 'reshow', readonly notice: string }
  | { readonly kind: 'closed' }
  | { readonly kind: 'started', readonly begun: Extract<BeginResult, { ok: true }>, readonly legs: readonly Leg[], readonly accept: OfferAccept }

export function createPaymentSheet (deps: AskPaymentDeps): PaymentSheet {
  const log = deps.log ?? warn

  async function replan (services: PlanServices, input: PaymentSheetInput, session: Session): Promise<void> {
    const planned = await planRoutes(services, input.origin, input.ask, input.signal, (asset) => input.offer.accepts.find((accept) => sameAsset(accept.asset, asset))?.to)
    session.routes = planned.routes
    session.feeShort = planned.feeShort
    session.unpriced = planned.unpriced
    if (planned.unpriced.length > 0) log(`[pay] ways to pay for ${input.origin} were left out: ${planned.unpriced.map((reason) => UNPRICED_LOG[reason]).join('; ')}`)
    session.ranked = rankedRows(services, input, session)
    // Named in the words for holdings that fall short: the one address an Ethereum payment is paid from.
    const sender = deps.shell.findTab(input.tab)?.sender
    if (session.paying === undefined && (session.ranked.length === 0 || session.feeShort.length > 0) && sender !== undefined) session.paying = await deps.ownAddress({ code: ETHEREUM_CODE, asset: NATIVE_SYMBOL }, { origin: input.origin, sender }, input.signal).catch((): undefined => undefined)
  }

  /** The row pressed, read again if its quote is about to run out, prepared for the payee and handed to the runner; or why the sheet must be drawn again. */
  async function pay (services: PlanServices, input: PaymentSheetInput, session: Session, sender: number): Promise<PayOutcome> {
    const { origin, offer, ask, signal } = input
    const shown = session.ranked.find((entry) => entry.route.id === session.chosen)
    if (offer.deadlineAt !== undefined) {
      const passed = services.now() >= offer.deadlineAt
      if (passed || (shown !== undefined && !finishesBefore(shown.route, offer.deadlineAt, services.now()))) {
        session.ranked = rankedRows(services, input, session)
        selectRow(session, undefined)
        return { kind: 'reshow', notice: passed ? DEADLINE_PASSED_WORDS : TOO_LATE_WORDS }
      }
    }
    if (shown === undefined) return { kind: 'reshow', notice: PRICE_CHANGED_WORDS }
    let route = shown.route
    if (route.expiresAt - services.now() < REFRESH_MARGIN_MS) {
      const before = session.ranked
      try {
        await replan(services, input, session)
      } catch {
        return signal.aborted ? { kind: 'closed' } : { kind: 'reshow', notice: NOT_PREPARED_WORDS }
      }
      if (signal.aborted) return { kind: 'closed' }
      const fresh = session.ranked.find((entry) => entry.route.id === shown.route.id)
      if (fresh === undefined || !sameSheet(before, session.ranked)) {
        selectRow(session, shown.route.id)
        return { kind: 'reshow', notice: PRICE_CHANGED_WORDS }
      }
      route = fresh.route
    }
    const accept = acceptOf(route, offer)
    const first = route.legs[0]
    if (accept === undefined || first === undefined) return { kind: 'reshow', notice: NOT_PREPARED_WORDS }
    // A send made in the wallet page pays as the page and the one send, which is how the wallet's signature finds the send's entry: the sheet and the record of the gate name the page alone.
    const payer: Payer = { origin: input.own === undefined ? origin : ownSendPayer(input.own.token), sender }
    const destinations: string[] = []
    for (const [at, leg] of route.legs.entries()) {
      const destination = at === route.legs.length - 1 ? destinationOf(accept, route) : await deps.ownAddress(leg.to, payer, signal)
      if (destination === undefined) return signal.aborted ? { kind: 'closed' } : { kind: 'reshow', notice: NOT_PREPARED_WORDS }
      destinations.push(destination)
    }
    const facilitators = services.facilitators(origin)
    const facilitator = facilitators.find((candidate) => candidate.id === first.facilitator)
    if (facilitator === undefined) return { kind: 'reshow', notice: NOT_PREPARED_WORDS }
    // A later leg's payee is checked here, before the first leg is prepared or signed: it would otherwise be met only after the funds had moved.
    for (const [at, leg] of route.legs.entries()) {
      if (at === 0) continue
      const check = facilitators.find((candidate) => candidate.id === leg.facilitator)?.checkDestination
      if (check === undefined) continue
      let refused: string | undefined
      try {
        refused = await check(leg, destinations[at] as string, signal)
      } catch (error) {
        refused = `the payee could not be checked: ${error instanceof Error ? error.message : String(error)}`
      }
      if (signal.aborted) return { kind: 'closed' }
      if (refused !== undefined) {
        log(`[pay] the payee of ${origin} is refused for step ${String(at + 1)}: ${refused}`)
        return { kind: 'reshow', notice: NOT_PREPARED_WORDS }
      }
    }
    // The fee of every later step is read again before the first moves anything: a rise past the margin the plan reserved is found here, not after the funds moved.
    const rise = await laterFeeRise(facilitators, route, services.now(), signal)
    if (signal.aborted) return { kind: 'closed' }
    if (rise !== undefined) {
      log(rise === 'changed'
        ? `[pay] a later step for ${origin} names other contracts at Pay than the ones it was scored by; nothing was sent`
        : `[pay] the network fee of ${rise === 'unread' ? 'a later step' : `step ${String(rise + 1)}`} for ${origin} ${rise === 'unread' ? 'could not be read' : 'rose past what the route reserved'} at Pay; nothing was sent`)
      if (rise === 'unread') return { kind: 'reshow', notice: NOT_PREPARED_WORDS }
      try { await replan(services, input, session) } catch { return signal.aborted ? { kind: 'closed' } : { kind: 'reshow', notice: NOT_PREPARED_WORDS } }
      selectRow(session, undefined)
      return signal.aborted ? { kind: 'closed' } : { kind: 'reshow', notice: rise === 'changed' ? PRICE_CHANGED_WORDS : FEE_ROSE_WORDS }
    }
    let prepared: PreparedLeg
    try {
      prepared = await facilitator.prepare(first, { destination: destinations[0] as string }, signal)
    } catch {
      return signal.aborted ? { kind: 'closed' } : { kind: 'reshow', notice: NOT_PREPARED_WORDS }
    }
    // What the payee is owed is held at the first leg as it is at every other: a price that moved, or a facilitator that answers low, never lowers it.
    // The last leg owes the output the person confirmed and any other the input the next leg was quoted to take in; a shortfall is not offered again.
    const owed = route.legs[1]?.input ?? first.output
    if (!(typeof prepared.output === 'bigint' && prepared.output >= owed)) {
      try {
        await replan(services, input, session)
      } catch {
        return signal.aborted ? { kind: 'closed' } : { kind: 'reshow', notice: NOT_PREPARED_WORDS }
      }
      if (signal.aborted) return { kind: 'closed' }
      selectRow(session, undefined)
      return { kind: 'reshow', notice: PRICE_CHANGED_WORDS }
    }
    if (changesOnPrepare(first, prepared).length > 0) {
      // The sheet the person pressed Pay on is not the payment that would be made: it is drawn again with the prepared amounts.
      const changed = legAsPrepared(first, prepared)
      session.routes = session.routes.map((candidate) => candidate.id === route.id ? { ...candidate, legs: [changed, ...candidate.legs.slice(1)] } : candidate)
      session.ranked = rankedRows(services, input, session)
      selectRow(session, route.id)
      // Only what leaves the wallet is said again in figures: the row shows the new one, and the person is owed the old one beside it.
      const taken = (units: bigint): string => coinWords(units, first.from, { decimalsOf: decimalsIn(services) })
      const took = changed.input === first.input ? '' : ` It now takes ${taken(changed.input)}, not ${taken(first.input)}.`
      return { kind: 'reshow', notice: `${AMOUNTS_CHANGED_WORDS}${took}` }
    }
    if (signal.aborted || !deps.shell.stillOn(input.tab, origin)) return { kind: 'closed' }
    const runner = deps.runner()
    if (runner === undefined) return { kind: 'reshow', notice: NOT_READY_WORDS }
    const begun = runner.begin(confirmedPayment({
      payer,
      legs: route.legs,
      details: destinations.map((destination) => ({ destination })),
      first: prepared,
      unit: ask.unit,
      amount: offer.amount.value,
      waived: session.waived,
      ...(offer.deadlineAt === undefined ? {} : { deadlineAt: offer.deadlineAt })
    }))
    if (!begun.ok) {
      log(`[pay] the payment for ${origin} was not started: ${begun.reason}`)
      return { kind: 'reshow', notice: begun.kept === true ? KEPT_FULL_WORDS : begun.reason === 'full' ? FULL_WORDS : begun.reason === 'busy' ? BUSY_WORDS : NOT_STARTED_WORDS }
    }
    return { kind: 'started', begun, legs: route.legs, accept }
  }

  /**
   * The hold on the tab ends at the last leg's signature, with the payment, or when the runner no longer has it. A payment that waits for the person to do something else than sign on
   * this tab (a network fee to cover) leaves the tab free, so the page's next request is shown, and takes it again when the payment goes on, if the tab is still on the site that paid:
   * a page opened there since is not held behind the step.
   */
  function releaseWhenSigned (runner: PaymentRunner, id: string, outcome: Promise<unknown>, hold: PaymentHold, retake: () => PaymentHold | undefined): void {
    let held: PaymentHold | undefined = hold
    let stop: () => void = () => {}
    const release = (): void => { stop(); held?.release(); held = undefined }
    stop = runner.onChange(() => {
      const item = runner.view().items.find((candidate) => candidate.id === id)
      const last = item?.legs[item.legs.length - 1]
      // A payment parked for a forward signature keeps the tab: it is asked on this tab again, and a page that could free the tab by cancelling a sheet could ask its own request first.
      const signatureDue = item?.legs.some((leg) => leg.icon === 'asking-parked') === true
      if (item === undefined || item.status === 'stopped' || item.status === 'done' || (last !== undefined && PAST_SIGNATURE.has(last.icon))) release()
      else if (item.status === 'waiting' && !signatureDue) { held?.release(); held = undefined }
      else held ??= retake()
    })
    outcome.then(release, release)
  }

  /** The words over the signature the runner asks for now, from the leg the payment is at; none while it asks for none, so a sheet of another payment on the tab is not given its step. */
  function currentStep (runner: PaymentRunner | undefined, id: string, legs: readonly Leg[]): string | undefined {
    const item = runner?.view().items.find((candidate) => candidate.id === id)
    if (isAddressWait(item?.now)) return 'Waiting for an earlier payment from this address to go through'
    const at = item?.legs.findIndex((leg) => leg.icon === 'asking') ?? -1
    return at === -1 ? undefined : stepWords(legs, at)
  }

  return {
    async show (input) {
      const planned = deps.plan()
      const services = planned === undefined ? undefined : ownSendServices(planned, input.own)
      const target = deps.shell.findTab(input.tab)
      if (services === undefined || target === null) return CLOSED
      const { origin, offer, signal } = input
      let started: { readonly id: string, readonly legs: readonly Leg[] } | undefined
      const holdOptions = { stepWords: () => started === undefined ? undefined : currentStep(deps.runner(), started.id, started.legs) }
      const hold = deps.shell.hold(target.window, target.tabId, holdOptions)
      if (hold === undefined) return CLOSED
      let handedOver = false
      let confirmation: Confirmation | undefined
      try {
        const session: Session = { routes: [], feeShort: [], unpriced: [], paying: undefined, waived: [], ranked: [], selected: undefined, chosen: undefined, notice: undefined }
        try {
          await replan(services, input, session)
        } catch (error) {
          log(`[pay] the routes for ${origin} could not be planned: ${error instanceof Error ? error.message : String(error)}`)
        }
        if (signal.aborted) return CLOSED
        if (input.own !== undefined && services.facilitators(origin).length === 0) session.notice = NOTHING_CARRIES_WORDS
        if (deps.runner() === undefined) {
          session.ranked = []
          session.notice = NOT_READY_WORDS
        }
        selectRow(session, undefined)
        const ids = createIds()
        const names = new Map<string, string | undefined>()
        for (const code of new Set(session.routes.map((route) => route.legs[0]?.from.code))) {
          if (code !== undefined) names.set(code, await deps.account(code).catch(() => undefined))
        }
        const account = (code: string): string | undefined => names.get(code)
        const site = await deps.siteScore(input.tab, origin).catch(() => ({ level: null as ScoreLevel | null }))
        // Read for the one fact the sheet needs of it: whether a Bitcoin payment from this address is built on an earlier payment's coins.
        const bitcoinFrom = deps.pending().length === 0 ? undefined : await deps.ownAddress(BITCOIN_ASSET, { origin, sender: target.sender }, signal).catch(() => undefined)
        for (;;) {
          // The routes, the account and the score were awaited: the page may have left, or given way to another document of the tab whose
          // reply this sheet would be, in between, and nothing is drawn for it.
          if (signal.aborted || hold.navigated() || !deps.shell.stillOn(input.tab, origin)) return CLOSED
          const control = createControl(deps, services, input, session, ids, account, bitcoinFrom)
          const next = deps.shell.open(target.window, target.tabId, specOf(origin, site, offer, input.unprotected, control.frame(), input.own), { signal, payment: control })
          // The new sheet is asked before the old one is closed, so the page behind them is never left without one.
          confirmation?.finish()
          confirmation = next
          if (await next.answer !== 'confirm') return CLOSED
          input.onConfirm?.()
          const outcome = await pay(services, input, session, target.sender)
          if (outcome.kind === 'closed') return CLOSED
          if (outcome.kind === 'reshow') {
            session.notice = outcome.notice
            continue
          }
          const { begun, accept, legs } = outcome
          started = { id: begun.id, legs }
          handedOver = true
          releaseWhenSigned(deps.runner() as PaymentRunner, begun.id, begun.outcome, hold, () => deps.shell.stillOn(input.tab, origin) ? deps.shell.hold(target.window, target.tabId, holdOptions) : undefined)
          const completion: Promise<PaymentEnd> = (async () => {
            const result = await begun.outcome
            const [txid, preimage] = [await begun.txid, await begun.preimage]
            if (result !== 'paid') return { kind: 'failed' }
            // A Lightning invoice is proven paid by its preimage, anything else by the transaction that paid it.
            const proof = legs[legs.length - 1]?.to.code === LIGHTNING.code ? preimage === undefined ? undefined : { preimage } : txid === undefined ? undefined : { txid }
            if (proof === undefined) return { kind: 'failed' }
            const receipt: PaymentReceipt = { accepted: accept.index, ...proof }
            return { kind: 'paid', receipt }
          })()
          return { kind: 'confirmed', completion }
        }
      } catch (error) {
        log(`[pay] the payment sheet for ${origin} failed: ${error instanceof Error ? error.message : String(error)}`)
        return CLOSED
      } finally {
        confirmation?.finish()
        if (!handedOver) hold.release()
      }
    }
  }
}
