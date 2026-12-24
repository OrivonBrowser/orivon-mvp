// Asks the row of a payment link's scheme what the link asks to be paid, as the browser's own call. The row may ask a server the link names, which the page chose: for a page in a tunnel that goes through it.
import type { WebContents } from 'electron'
import { LINK_PAYMENT_CODE } from '../../integrations/dependency-graph.js'
import type { ReadWay } from '../route/read-way.js'
import type { StandardRouter } from '../standards/standard-router.js'
import type { PaymentLinksDeps } from './pay-link.js'

/** The caller of a link's read: the browser's own, which names no page. */
const LINK_CALLER = 'internal:browser'

/** `router` is read at each link; `wayOf` says how the page in a web contents leaves. */
export function linkReaderOver (router: () => Pick<StandardRouter, 'callInternal'> | undefined, wayOf: (webContentsId: number) => ReadWay): PaymentLinksDeps['read'] {
  return async (entry, link, tab) => {
    const over = router()
    if (over === undefined || entry.principal === undefined) throw new Error('the standards have not started')
    const way = wayOf((tab as WebContents).id)
    return await over.callInternal(LINK_CALLER, LINK_PAYMENT_CODE, 'read', [link], { provider: entry.principal, ...(way === 'own' ? {} : { tunnel: way }) })
  }
}
