// A `bitcoin:` link the person clicked, paid in the payment sheet: the link is read once (`../../protocols/links/`) into the payment
// request it makes (`bitcoin-link-plan.ts`), and the sheet opens on the tab that held the link with the routes that can pay it. The
// asker is that page, so the sheet says who wants the payment and never where the money goes by the page's word: the address comes from
// the link, and a page can write any. Nothing is signed or sent here; the sheet and the payments do that, after the person confirms.
// One link at a time for a tab.
import { parseBitcoinUri } from '../../protocols/links/bip321.js'
import type { BuiltinLinkHandler } from '../scheme-routing/builtin-handlers.js'
import type { BuiltInLinkSource } from '../sessions/external-links.js'
import { FRAMED_WORDS, LINK_NOTICE_TITLE, NOT_STARTED_WORDS, UNREADABLE_WORDS, planOf } from './bitcoin-link-plan.js'
import type { LinkNotice, LinkPayer } from './bitcoin-link-plan.js'

export interface BitcoinLinkDeps {
  /** Tells the person something on the tab the link came from, with a Close; settles when they closed it. */
  readonly tell: (tab: unknown, origin: string, notice: LinkNotice) => Promise<void>
  /** Opens the payment sheet for the request the link made. */
  readonly pay: LinkPayer
  /** Whether the tab's top frame is still on `origin`: a link in a frame of another site is not paid. */
  readonly stillOn: (tab: unknown, origin: string) => boolean
  /** A private window pays nothing: the payment sheet does not run there. */
  readonly privateSession: boolean
  readonly now: () => number
  readonly log?: (message: string) => void
}

export function createBitcoinLinks (deps: BitcoinLinkDeps): BuiltinLinkHandler {
  const log = deps.log ?? ((message: string) => { console.warn(message) })
  /** The tabs with a link in hand: a second link waits for the person to deal with the first, as a second question would. */
  const busy = new WeakSet<object>()

  async function handle (url: string, from: BuiltInLinkSource): Promise<void> {
    const link = parseBitcoinUri(url)
    if (!link.ok) return
    const plan = planOf(link.value, deps.privateSession, deps.now())
    const tell = async (words: string): Promise<void> => { await deps.tell(from.tab, from.origin, { title: LINK_NOTICE_TITLE, message: words }) }
    if (plan.kind === 'say') {
      await tell(plan.words)
      return
    }
    if (!deps.stillOn(from.tab, from.origin)) {
      log('[wallet] a bitcoin: link was not paid: it came from a frame')
      await tell(FRAMED_WORDS)
      return
    }
    const opened = await deps.pay(from, plan.request)
    if (opened.kind === 'begun') return
    log(`[wallet] a bitcoin: link was not paid: ${opened.why}`)
    // A sheet already up on the tab, or the person's own no, needs no word; a link the browser could not use, or a payment it could not start, does.
    if (opened.why === 'unreadable') await tell(UNREADABLE_WORDS)
    else if (opened.why === 'failed') await tell(NOT_STARTED_WORDS)
  }

  return {
    open: (url, from) => {
      const tab = from.tab as object
      if (busy.has(tab)) return
      busy.add(tab)
      handle(url, from)
        .catch((error: unknown) => { log(`[wallet] a bitcoin: link failed: ${String(error)}`) })
        .finally(() => { busy.delete(tab) })
    }
  }
}
