// A page's `orivon.pay`, from the control channel to the sheet and back to what the page may read. The transport has checked the shape of the
// message and asked the person for the site's right to ask; this decides the rest from the sending tab and never from the payload.
//
// The gate every payment passes, from a page or from main (`beginInternal`), in this order. The one thing read before it is the person's input,
// which is read and spent the moment the call arrives (step 4), so nothing else, a pop-up say, can take the click while the person is asked or
// the trust is read; main takes it itself (`takeInput`) for a payment it needs a while to make. A call that ends with no sheet shown, unless the person turned it down, gives the
// click back, so a page that falls back to opening a window on it may:
//   1. the sender is a normal tab showing a secure page (https, a file of this computer, or this machine; for an own send, the wallet page), else `unavailable` (an app's hidden
//      child host runs in the app's own session and origin, belongs to no tab, and is never shown a sheet nor lent a tab's click; a plain-http
//      page's script can be written by anyone on the network, and so can its address's);
//   2. the request is read as far as the browser can by itself (`pay-offer.ts`), else `invalid`;
//   3. the tab has no payment on screen, else `limit`;
//   4. the browser saw the person's click or key press in that tab, else `denied`: one input, one sheet;
//   5. the site's right to ask, else `denied`; the call is still wanted (its budget has not ended) and the tab still shows the page, else nothing
//      is shown.
// The payment belongs to the document that made the call. From the moment the call arrives, before anything is awaited, until the sheet is
// answered, the tab is watched for a main-frame commit of another document (a reload included, a hash change or `pushState` not): one ends the
// call `closed` with no sheet, or closes the sheet that is open. The trust of the page the tab shows is read twice, as the call arrives and again
// once the person has answered. A page whose files an unprotected mount served (an https name loaded through plain HTTP with nothing checking the
// files) still reaches the sheet, which marks it Unprotected and leaves the decision to the person; either read saying unprotected marks it, and a
// trust that cannot be read counts as unprotected. The call then answers with the payment's id; the Cryptos judge the addresses, and the sheet opens. Every
// payment that ends unpaid before the person confirmed a route ends the same way, `denied`, whether they closed the sheet, nothing could pay it, no address of it
// could be paid or the window is private; the sheet, or the notice in its place, alone tells the person why. A sheet that is open also ends when the person switches the payments standard off, a right of a site
// staying held for when it is on again, and the person is told why in a notice.

import { fail } from '../../broker/errors.js'
import { isSecurePageOrigin } from '../../broker/policy/origin.js'
import type { PayBegin, PayGrant, PayHost, PayStatusAnswer, PayStatusCall } from '../../broker/transport/pay-host.js'
import type { PaymentReceipt, PaymentStatus } from '../../contracts/index.js'
import { untilAborted } from '../../payments/compose.js'
import type { PayeeJudge, PaymentAsk } from '../../payments/types.js'
import { OWN_SEND_ORIGIN } from '../wallet/send-book.js'
import type { OwnSendFacts } from '../wallet/send-door.js'
import { judgeOffer, readRequest } from './pay-offer.js'
import type { Offer, PayOffer } from './pay-offer.js'
import { createPayRecords, isTerminal, PAY_STATUS_POLL_MS } from './pay-records.js'
import type { PayRecord } from './pay-records.js'
import type { PaymentEnd, PaymentSheet, PaymentSheetResult } from './pay-sheet.js'

/** What the person is told when a payment is asked in a private window, where nothing is paid. */
export const PRIVATE_WORDS = 'Payments are not available in a private window.'
/** What the person is told when the Crypto of the coin refuses the address a page asked to be paid at, which the page is not told. */
export const REFUSED_PAYEE_WORDS = 'The address this page asked to be paid at is not one of its coin, so nothing was sent.'
/** What they are told when nobody judged the address, which says nothing of it. */
export const UNJUDGED_PAYEE_WORDS = 'Orivon could not check the address to pay: no Crypto of its coin is on, or it did not answer. Nothing was sent.'
export const NO_SHEET_WORDS = 'This version of Orivon cannot show a payment sheet yet, so nothing was sent.'
/** What the person is told when a sheet they were deciding on goes because they switched the payments standard off. */
export const PAYMENTS_OFF_WORDS = 'Payments were turned off in Settings > Integrations > Standards, so this payment was stopped and nothing was sent.'

export interface PayRequestDeps {
  /** Whether the sender is a normal tab's WebContents. */
  readonly isTab: (sender: object) => boolean
  /** Whether the browser itself saw a click or key press in the tab that is recent and unspent. */
  readonly personInput: (tab: object) => boolean
  /** That input, to be spent now or later: what it answers marks it spent and returns what gives it back, for a call that ends before any sheet was shown; undefined when something spent it meanwhile. */
  readonly holdInput: (tab: object) => () => (() => void) | undefined
  /**
   * Whether the files of the page `origin` that `tab` shows came from an unprotected mount: a web server over plain HTTP with nothing checking
   * them, which anyone on the path could have rewritten whatever its name. Read as the call arrives and again once the person has answered the site's
   * question, never remembered.
   */
  readonly servedUnprotected: (tab: object, origin: string) => Promise<boolean>
  /** Whether the top frame of `tab` shows the wallet page, from the address main committed to it. Absent, no tab does and no own send passes. */
  readonly showsWallet?: ((tab: object) => boolean) | undefined
  /**
   * Tells `onChange` when `tab` commits a document other than the one it shows now: a main-frame navigation that crosses documents (a reload
   * is one), or the tab's contents going. A hash change or a `pushState` keeps the document and is not told. Returns what stops the watch.
   */
  readonly watchDocument: (tab: object, onChange: () => void) => () => void
  /** The payment sheet. Absent, the person is told there is none and the payment ends unpaid. */
  readonly sheet?: PaymentSheet | undefined
  /** Tells the person something on the tab, with a Close; settles when they closed it or the tab went. */
  readonly notify: (tab: object, origin: string, words: string) => Promise<void>
  /**
   * Tells `onChange` whenever the person's switches may have changed, and returns what stops it. A sheet open for a payment whose right can be switched off
   * (`PayGrant.standardOff`) reads the switch on each one. Absent, the switch ends no sheet that is already open.
   */
  readonly watchSwitches?: ((onChange: () => void) => () => void) | undefined
  /** A private window pays nothing; its sheet is a notice. */
  readonly privateSession: boolean
  /** Who says, for the site at `origin`, whether an address can be paid. */
  readonly payee: (origin: string) => PayeeJudge
  readonly now: () => number
  /** An unguessable id for a payment. */
  readonly randomId: () => string
  readonly log?: ((message: string) => void) | undefined
}

/** What main hands the gate for a payment it built itself (a compatibility global): the offer is already read, and the right to ask is held through `grant`. */
export interface InternalBegin {
  readonly origin: string
  readonly sender: unknown
  readonly offer: PayOffer
  readonly ask: PaymentAsk
  readonly stillOn?: () => boolean
  readonly grant: () => Promise<PayGrant>
  readonly abandoned: AbortSignal
  /** Set by main alone, for the wallet page's own send: the gate lets it in only from a tab that shows the wallet page, under that page's origin. */
  readonly own?: OwnSendFacts
  /** The press this payment answers, taken when it was made (`takeInput`), for a payment that takes a while to make. Absent, the press is read now. */
  readonly input?: TakenInput
  /** With `own`: told when the person confirmed a route in the sheet, which leaves the gate's record asking until the sheet has returned. */
  readonly onConfirm?: () => void
  /** With `own`: told when the tab commits another document while the call is watched, a reload of the wallet page included, which closes the sheet the person was asked on. */
  readonly onNavigate?: () => void
}

/** What main gave a send of the wallet page besides its rows: the sheet is handed the rows, and tells `onConfirm` of the person's Confirm. */
interface OwnSend { readonly facts: OwnSendFacts, readonly onConfirm: (() => void) | undefined }

/** The person's press in a tab as it stood when it was taken: whether there was one, which is then spent, and what gives it back when it led to nothing. */
export interface TakenInput { readonly fresh: boolean, readonly giveBack: () => void }

export interface PayRequests extends PayHost {
  /** Reads and spends the person's press in `tab` now, for a payment whose request is still to be read or judged: handed to `beginInternal` as `input`, or given back. */
  takeInput (tab: unknown): TakenInput
  /** Reads the press in the tab now and spends it only when the answer is called, which a payment does: until then the page may use its click for a pop-up of its own, or for another payment, and then this one has none. */
  seeInput (tab: unknown): () => TakenInput
  /** The gate of `begin` for an offer main built; every check but the reading of a page's request. */
  beginInternal (call: InternalBegin): Promise<{ readonly id: string }>
  /** Where payment `id` of `origin` is now, read directly for main's own readers; an id that is unknown, another origin's or forgotten reads `denied`, as it does to a page. */
  read (origin: string, id: string): PayStatusAnswer
  /**
   * Where the payment is once it differs from `since` (at once when `since` is absent or it already has ended), or as it is when `signal` aborts. It waits on the payment's changes
   * alone, so it takes no part of the long polls an origin may have waiting and never ends with an error for want of one.
   */
  wait (origin: string, id: string, since: PaymentStatus | undefined, signal: AbortSignal): Promise<PayStatusAnswer>
}

/** The watch on the tab's document from the call's arrival: `left` aborts when the tab commits another one, and `stop` ends the watch. */
interface DocumentWatch { readonly left: AbortSignal, readonly stop: () => void }

/** The tab a call came from, whether the person's input was there, and is now spent, when the call arrived, and what gives that input back. */
interface Arrived extends TakenInput { readonly tab: object }

/** What the sheet, or a notice in its place, came to. */
interface Shown {
  readonly result: PaymentSheetResult
  /** The ways to be paid the sheet was given, by their places in the page's request. */
  readonly places: readonly number[]
  /** A notice told the person why there is no sheet. */
  readonly noticed?: true
}
const UNSHOWN: Shown = { result: { kind: 'closed' }, places: [] }

const receiptOk = (receipt: PaymentReceipt, places: readonly number[]): boolean => {
  if (!places.includes(receipt.accepted)) return false
  const { txid, preimage } = receipt
  if (txid !== undefined) return preimage === undefined && typeof txid === 'string' && txid.length >= 1 && txid.length <= 128
  return typeof preimage === 'string' && /^[0-9a-f]{64}$/.test(preimage)
}

const NOTHING = (): void => {}

const answerOf = (record: PayRecord): PayStatusAnswer => record.receipt === undefined ? { status: record.status } : { status: record.status, receipt: record.receipt }

export function createPayRequests (deps: PayRequestDeps): PayRequests {
  const log = deps.log ?? ((message: string) => { console.warn(message) })
  const records = createPayRecords(deps.randomId)
  /** The tabs with a sheet on screen: a second payment in one waits for the person to deal with the first. */
  const onScreen = new WeakSet<object>()

  /** Shows the sheet of what `offered` answers, or the notice that stands in for it, and says how it ended. A private window pays nothing and asks no Crypto, whoever the request names. */
  async function show (origin: string, tab: object, offered: () => Promise<Offer>, unprotected: boolean, signal: AbortSignal, own: OwnSend | undefined): Promise<Shown> {
    const notice = async (words: string): Promise<Shown> => { await deps.notify(tab, origin, words); return { ...UNSHOWN, noticed: true } }
    if (deps.privateSession) return await notice(PRIVATE_WORDS)
    if (deps.sheet === undefined) return await notice(NO_SHEET_WORDS)
    const read = await untilAborted(offered(), signal).catch((error: unknown) => { if (signal.aborted) return undefined; throw error })
    // The page left, or the person or the site's right ended the payment, while its addresses were judged: nothing is drawn.
    if (read === undefined) return UNSHOWN
    if (!read.ok) {
      log(`[pay] ${origin} asked for a payment that was not shown: ${read.message}`)
      return await notice(read.why === 'unjudged' ? UNJUDGED_PAYEE_WORDS : REFUSED_PAYEE_WORDS)
    }
    const { offer, ask } = read
    const result = await deps.sheet.show({ origin, tab, offer, ask, unprotected, signal, ...(own === undefined ? {} : { own: own.facts, ...(own.onConfirm === undefined ? {} : { onConfirm: own.onConfirm }) }) })
    return { result, places: offer.accepts.map(({ index }) => index) }
  }

  async function run (record: PayRecord, tab: object, offered: () => Promise<Offer>, unprotected: boolean, grant: PayGrant, watch: DocumentWatch, own: OwnSend | undefined): Promise<void> {
    const sheetEnds = new AbortController()
    const withdraw = (): void => { sheetEnds.abort() }
    grant.signal.addEventListener('abort', withdraw, { once: true })
    watch.left.addEventListener('abort', withdraw, { once: true })
    // A right that ended after the call was answered and before this turn has no event left to wait for: the sheet is told at once.
    if (grant.signal.aborted) withdraw()
    // The payments standard switched off ends the sheet as a revoke does, though the right stays held for when it is on again: read at each change of the switches, and now.
    let switchedOff = false
    const readSwitch = (): void => {
      if (switchedOff || grant.standardOff?.() !== true) return
      switchedOff = true
      withdraw()
    }
    const stopSwitchWatch = grant.standardOff === undefined ? NOTHING : deps.watchSwitches?.(readSwitch) ?? NOTHING
    readSwitch()
    let shown = UNSHOWN
    // The tab may have committed another document since the call was answered: nothing is drawn for a page that is gone.
    if (!watch.left.aborted) {
      try {
        shown = await show(record.origin, tab, offered, unprotected, sheetEnds.signal, own)
      } catch (error) {
        log(`[pay] the sheet for ${record.origin} failed: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
    watch.stop()
    stopSwitchWatch()
    watch.left.removeEventListener('abort', withdraw)
    grant.signal.removeEventListener('abort', withdraw)
    onScreen.delete(tab)
    grant.release()
    const { result } = shown
    if (result.kind === 'closed') {
      records.move(record, 'denied')
      // A sheet taken down while the person was deciding, by the switch or (for a send) by one who gave words, tells the person why it went. Nothing waits on the person's Close.
      // A notice in the sheet's place is not a sheet the switch took down, and a page that left has no one to tell.
      const switched = switchedOff && shown.noticed !== true
      const given = own !== undefined && typeof grant.signal.reason === 'string' ? grant.signal.reason : undefined
      const why = watch.left.aborted ? undefined : switched ? PAYMENTS_OFF_WORDS : given
      if (why !== undefined) deps.notify(tab, record.origin, why).catch((error: unknown) => { log(`[pay] the person could not be told why a send was taken down: ${error instanceof Error ? error.message : String(error)}`) })
      return
    }
    records.move(record, 'paying')
    let end: PaymentEnd
    try { end = await result.completion } catch { end = { kind: 'failed' } }
    if (end.kind === 'paid' && receiptOk(end.receipt, shown.places)) records.move(record, 'paid', end.receipt)
    else records.move(record, 'failed')
  }

  /** Whether nothing is wanted of the call any more: its budget ended, the tab committed another document, or it shows another page. */
  const gone = (call: Pick<InternalBegin, 'abandoned' | 'stillOn'>, watch: DocumentWatch): boolean => call.abandoned.aborted || watch.left.aborted || call.stillOn?.() === false

  async function start (call: Omit<InternalBegin, 'offer' | 'ask'> & Arrived & { readonly offered: () => Promise<Offer> }): Promise<{ readonly id: string }> {
    const { tab, origin } = call
    if (onScreen.has(tab)) {
      call.giveBack()
      throw fail('limit', 'this tab already has a payment on screen')
    }
    onScreen.add(tab)
    let grant: PayGrant | undefined
    let record: PayRecord
    let marked: boolean
    const left = new AbortController()
    let stopWatching = NOTHING
    const watch: DocumentWatch = { left: left.signal, stop: () => { stopWatching() } }
    try {
      // The input counted as the person's when the call arrived: the trust read in between can take longer than the window an input lasts.
      if (!call.fresh) throw fail('denied', 'orivon.pay needs a click or key press in the page')
      // Before the first wait: a script can reload the tab and ask at once, and the document that commits then is not the one that asked, whatever the trust reads say.
      stopWatching = deps.watchDocument(tab, () => { call.onNavigate?.(); left.abort() })
      // The wallet page is the browser's own: what served it is never asked, and an own send is never marked.
      const arrival = call.own === undefined ? unprotected(tab, origin) : Promise.resolve(false)
      grant = await call.grant()
      if (gone(call, watch)) throw fail('closed', 'the page that asked has left')
      // The question can take as long as the person likes, and the tab may have loaded the same name from another source meanwhile. Either page unprotected marks the sheet.
      const answered = call.own === undefined && await unprotected(tab, origin)
      marked = answered || await arrival
      // The read takes a round trip to the verifier, in which the page can have gone.
      if (gone(call, watch)) throw fail('closed', 'the page that asked has left')
      record = records.open(origin)
    } catch (error) {
      watch.stop()
      grant?.release()
      onScreen.delete(tab)
      // Nothing was shown, so the click is the page's to use again, unless the person answered a question on it.
      if ((error as { code?: unknown }).code !== 'denied') call.giveBack()
      throw error
    }
    const held = grant
    // The sheet opens after the page has its answer, so a page whose call ended meanwhile never leaves a sheet it cannot hear about.
    setImmediate(() => {
      run(record, tab, call.offered, marked, held, watch, call.own === undefined ? undefined : { facts: call.own, onConfirm: call.onConfirm }).catch((error: unknown) => {
        log(`[pay] the payment for ${origin} could not be carried on: ${error instanceof Error ? error.message : String(error)}`)
        records.move(record, 'failed')
      })
    })
    return { id: record.id }
  }

  /** A trust that cannot be read is no proof that the files were checked, so it reads as unprotected. */
  async function unprotected (tab: object, origin: string): Promise<boolean> {
    try {
      return await deps.servedUnprotected(tab, origin)
    } catch (error) {
      log(`[pay] the trust of ${origin} could not be read: ${error instanceof Error ? error.message : String(error)}`)
      return true
    }
  }

  /** Read and spent in one step, before the first wait: a pop-up's own read of the input during the question or the trust read finds it spent. */
  const takeInput = (tab: unknown): TakenInput => seeInput(tab)()

  function seeInput (tab: unknown): () => TakenInput {
    if (typeof tab !== 'object' || tab === null || !deps.isTab(tab) || !deps.personInput(tab)) return () => ({ fresh: false, giveBack: NOTHING })
    const spend = deps.holdInput(tab)
    return () => {
      const giveBack = spend()
      return { fresh: giveBack !== undefined, giveBack: giveBack ?? NOTHING }
    }
  }

  function tabOf (sender: unknown, origin: string, own?: OwnSendFacts, taken?: TakenInput): Arrived {
    const refused = (words: string): never => { taken?.giveBack(); throw fail('unavailable', words) }
    if (typeof sender !== 'object' || sender === null || !deps.isTab(sender)) return refused('payments are asked for from a page in a tab')
    // An own send is the wallet page's alone, from a tab that shows it; a payment of any other origin takes the secure-page test whatever main says of it.
    if (own === undefined ? !isSecurePageOrigin(origin) : origin !== OWN_SEND_ORIGIN || deps.showsWallet?.(sender) !== true) return refused('payments are asked for from a secure page')
    return { tab: sender, ...taken ?? takeInput(sender) }
  }

  return {
    takeInput,
    seeInput,
    async begin (call: PayBegin) {
      const arrived = tabOf(call.sender, call.origin)
      const read = readRequest(call.request, deps.now())
      if (!read.ok) {
        log(`[pay] ${call.origin} asked for a payment that cannot be read: ${read.message}`)
        arrived.giveBack()
        throw fail('invalid', `orivon.pay: ${read.message}`)
      }
      return await start({ origin: call.origin, sender: call.sender, ...arrived, offered: async () => await judgeOffer(read, deps.payee(call.origin)), stillOn: call.stillOn, grant: call.grant, abandoned: call.abandoned })
    },
    async beginInternal (call) {
      return await start({ ...call, ...tabOf(call.sender, call.origin, call.own, call.input), offered: async () => await Promise.resolve({ ok: true, offer: call.offer, ask: call.ask }) })
    },
    async status (call: PayStatusCall) {
      const record = records.read(call.origin, call.id)
      // An id that is unknown, another origin's or no longer kept reads as a payment that ended unpaid: one answer for all three.
      if (record === undefined) return { status: 'denied' }
      if (call.since !== undefined && call.since === record.status && !isTerminal(record.status)) await records.changed(record, call.since, PAY_STATUS_POLL_MS, call.abandoned)
      return answerOf(record)
    },
    read (origin, id) {
      const record = records.read(origin, id)
      return record === undefined ? { status: 'denied' } : answerOf(record)
    },
    async wait (origin, id, since, signal) {
      const record = records.read(origin, id)
      if (record === undefined) return { status: 'denied' }
      if (!isTerminal(record.status)) await records.wait(record, since, signal)
      return answerOf(record)
    }
  }
}
