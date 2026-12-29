// Opens the payment sheet for a link the person followed, a link of a scheme whose active row opens payments. The link is a person's click on the tab and needs no site right to ask: the row that
// reads it (`LINK_PAYMENT_0_1`, given the link alone and never the page) says what the link asks to be paid, the browser reads that request as a page's would be read, and the sheet
// is the same one, naming the page that held the link. The gate is the page's own (`pay-request.ts`). The click is taken when the link is followed: the row and the Crypto that judges the address
// may each take longer to answer than a click lasts. What is held here is that only the row the person set for the scheme is asked, that its answer is whole and names no destination the link does
// not contain (`link-answer.ts`), and that the sheet opens on the tab the link was in and nowhere else. Tied to Electron through what it is given.
import type { PaymentRequest } from '../../contracts/index.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import type { BuiltInLinkSource } from '../sessions/external-links.js'
import type { LinkNotice } from '../wallet/shell-places.js'
import { readLinkAnswer } from './link-answer.js'
import type { PayeeJudge } from '../../payments/types.js'
import { readOffer } from './pay-offer.js'
import { PRIVATE_WORDS, UNJUDGED_PAYEE_WORDS } from './pay-request.js'
import type { PayRequests, TakenInput } from './pay-request.js'

/** The heading of every notice a link raises. */
export const LINK_NOTICE_TITLE = 'Payment link'
export const UNREADABLE_WORDS = 'Orivon could not read this link as a payment. Nothing was sent.'
export const NOT_STARTED_WORDS = 'Orivon could not start this payment. Nothing was sent.'
export const FRAMED_WORDS = 'This link is in a frame from another site, so Orivon will not ask you to pay it here. Nothing was sent.'

/** Why a payment sheet was not opened for a link's request; the person is told in words for the ones they did not cause. */
export type LinkRefusal = 'unreadable' | 'unjudged' | 'busy' | 'declined' | 'failed'

/** What opening the sheet came to. The payment itself is the sheet's and the payments': a link is done once the sheet is up. */
export type LinkPaid = { readonly kind: 'begun' } | { readonly kind: 'refused', readonly why: LinkRefusal }

/** Opens the payment sheet on the tab that held the link for the request the link made, as the integration named `readBy` read it; `input` is the click that followed it. */
export type LinkPayer = (from: { readonly tab: unknown, readonly origin: string }, request: PaymentRequest, readBy: string, input: TakenInput) => Promise<LinkPaid>

export interface LinkPayerDeps {
  readonly requests: Pick<PayRequests, 'beginInternal'>
  /** Who says, for the site at `origin`, whether an address can be paid. */
  readonly payee: (origin: string) => PayeeJudge
  readonly now: () => number
  /** Whether the tab's top frame is still on `origin`. */
  readonly stillOn: (tab: unknown, origin: string) => boolean
  readonly log?: (message: string) => void
}

/** The codes a gate refuses with, in the words of a link: a payment already on screen and a click the browser did not see are the person's to settle. */
function refusalOf (error: unknown): LinkRefusal {
  const code = (error as { code?: unknown }).code
  if (code === 'limit') return 'busy'
  if (code === 'denied' || code === 'closed') return 'declined'
  return 'failed'
}

export function createLinkPayer (deps: LinkPayerDeps): LinkPayer {
  const log = deps.log ?? ((message: string) => { console.warn(message) })
  return async (from, request, readBy, input) => {
    const read = await readOffer(request, deps.now(), deps.payee(from.origin))
    if (!read.ok) {
      log(`[pay] a link's request was not read: ${read.message}`)
      input.giveBack()
      return { kind: 'refused', why: read.why === 'unjudged' ? 'unjudged' : 'unreadable' }
    }
    // A link carries no right of a site that could be taken back, so the right it holds never ends, and the call is never abandoned.
    const never = new AbortController().signal
    try {
      await deps.requests.beginInternal({
        origin: from.origin,
        sender: from.tab,
        offer: { ...read.offer, amountBy: readBy },
        ask: read.ask,
        input,
        stillOn: () => deps.stillOn(from.tab, from.origin),
        grant: async () => await Promise.resolve({ signal: never, release: () => {} }),
        abandoned: never
      })
      return { kind: 'begun' }
    } catch (error) {
      return { kind: 'refused', why: refusalOf(error) }
    }
  }
}

export interface PaymentLinksDeps {
  /** Opens the payment sheet for the request the link made. */
  readonly pay: LinkPayer
  /** Takes the person's click in the tab (`PayRequests.takeInput`). */
  readonly takeInput: (tab: unknown) => TakenInput
  /** Tells the person something on the tab the link came from, with a Close; settles when they closed it. */
  readonly tell: (tab: unknown, origin: string, notice: LinkNotice) => Promise<void>
  /** Asks the row `entry` what `link` asks to be paid, as the browser's own call, with the link alone; `tab` only says by which way it is read, and the row is never told of it. Rejects when the row could not answer. */
  readonly read: (entry: IntegrationEntry, link: string, tab: unknown) => Promise<unknown>
  /** `row` as the registry holds it now, when it is switched on and Orivon has not turned it off; read at the moment of the ask, so a row switched off or removed since the link was followed is asked nothing. */
  readonly current: (row: IntegrationEntry) => IntegrationEntry | undefined
  /** Counts an answer the standard does not allow against the integration behind `principal`. */
  readonly strike: (principal: string, reason: string) => void
  /** Whether the tab's top frame is still on `origin`: a link in a frame of another site is not paid. */
  readonly stillOn: (tab: unknown, origin: string) => boolean
  /** A private window pays nothing, and no row is asked for a link followed there. */
  readonly privateSession: boolean
  readonly log?: (message: string) => void
}

export interface PaymentLinks {
  /** Reads `url` through `row`, the active row of its scheme, and opens the sheet on the tab it came from. Settles nothing for the caller: the person is told, or asked, on that tab. */
  readonly open: (row: IntegrationEntry, url: string, from: BuiltInLinkSource) => void
}

export function createPaymentLinks (deps: PaymentLinksDeps): PaymentLinks {
  const log = deps.log ?? ((message: string) => { console.warn(message) })
  /** The tabs with a link in hand: a second link waits for the person to deal with the first, as a second question would. */
  const busy = new WeakSet<object>()

  async function handle (row: IntegrationEntry, url: string, from: BuiltInLinkSource): Promise<void> {
    const tell = async (words: string): Promise<void> => { await deps.tell(from.tab, from.origin, { title: LINK_NOTICE_TITLE, message: words }) }
    if (deps.privateSession) {
      await tell(PRIVATE_WORDS)
      return
    }
    if (!deps.stillOn(from.tab, from.origin)) {
      log('[pay] a payment link was not paid: it came from a frame')
      await tell(FRAMED_WORDS)
      return
    }
    // The row is read again now: one switched off, removed, replaced or turned off by Orivon since the link was followed is asked nothing.
    const asked = deps.current(row)
    if (asked?.declaration?.type !== 'link-scheme' || asked.declaration.opens !== 'payment' || asked.principal === undefined) {
      log('[pay] a payment link was not read: its row is no longer the one that reads it')
      await tell(NOT_STARTED_WORDS)
      return
    }
    // Before the first wait of a link that goes on: what comes next can outlast a click.
    const input = deps.takeInput(from.tab)
    const stop = async (words: string): Promise<void> => { input.giveBack(); await tell(words) }
    let answer: unknown
    try {
      answer = await deps.read(asked, url, from.tab)
    } catch (error) {
      log(`[pay] a payment link was not read: ${String(error)}`)
      await stop(UNREADABLE_WORDS)
      return
    }
    const reading = readLinkAnswer(answer, url)
    if (reading.kind === 'wrong') {
      log(`[pay] a payment link's row answered ${reading.why}`)
      deps.strike(asked.principal, `answered what a link asks as ${reading.why}`)
      await stop(UNREADABLE_WORDS)
      return
    }
    // Said in the row's own name, never as the browser's: it is the row's word for why the link cannot be paid.
    if (reading.kind === 'say') {
      await stop(`${asked.name} says: ${reading.words}`)
      return
    }
    const opened = await deps.pay(from, reading.request, asked.name, input)
    if (opened.kind === 'begun') return
    log(`[pay] a payment link was not paid: ${opened.why}`)
    // A sheet already up on the tab, or the person's own no, needs no word; a link the browser could not use, or a payment it could not start, does.
    if (opened.why === 'unreadable') await tell(UNREADABLE_WORDS)
    else if (opened.why === 'unjudged') await tell(UNJUDGED_PAYEE_WORDS)
    else if (opened.why === 'failed') await tell(NOT_STARTED_WORDS)
  }

  return {
    open: (row, url, from) => {
      const tab = from.tab as object
      if (busy.has(tab)) return
      busy.add(tab)
      handle(row, url, from)
        .catch((error: unknown) => { log(`[pay] a payment link failed: ${String(error)}`) })
        .finally(() => { busy.delete(tab) })
    }
  }
}
