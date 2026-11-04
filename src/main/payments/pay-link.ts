// Opens the payment sheet for a request main built itself, a `bitcoin:` link the person clicked. The link is a person's click on the tab
// and needs no site right to ask: the gate is the page's own (`pay-request.ts`), the click is spent, the offer is read as a page's would
// be, and the sheet is the same. Tied to Electron through what it is given.
import type { LinkPayer, LinkRefusal } from '../wallet/bitcoin-link-plan.js'
import { readOffer } from './pay-offer.js'
import type { PayRequests } from './pay-request.js'

export interface LinkPayerDeps {
  readonly requests: Pick<PayRequests, 'beginInternal'>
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
  return async (from, request) => {
    const read = readOffer(request, deps.now())
    if (!read.ok) {
      log(`[pay] a link's request was not read: ${read.message}`)
      return { kind: 'refused', why: 'unreadable' }
    }
    // A link carries no right of a site that could be taken back, so the right it holds never ends, and the call is never abandoned.
    const never = new AbortController().signal
    try {
      await deps.requests.beginInternal({
        origin: from.origin,
        sender: from.tab,
        offer: read.offer,
        ask: read.ask,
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
