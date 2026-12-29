// Tied to Electron through the events of the `WebContents` it wires.
import type { WebContents } from 'electron'
import { loadTarget } from '../browsing/load-target.js'
import { isNavigationHeld } from './navigation-hold.js'
import { topInitiatorUrl } from './initiator-referrer.js'
import { loadForPage } from './page-started-load.js'

/** What opens a link to a gateway address as the name it stands for (../name-gateways/gateway-redirect.ts). */
export interface GatewayLinks {
  /** The address to open instead, or undefined to leave the link alone. */
  readonly target: (url: string) => string | undefined
  /** Opens that address in this tab; the tab's own partition rules apply to it. `from` is the page whose link it was. */
  readonly open: (url: string, from: string) => void
}

/** Chromium knows no `ipfs:` scheme and would offer a link to one to the OS; it loads here instead, from the URL its protocol serves it at. A gateway link is replaced the same way. */
export function loadServedAddresses (wc: WebContents, isInternalPage: () => boolean, gateway?: GatewayLinks, scoped?: (url: string) => boolean): void {
  wc.on('will-navigate', (event) => {
    if (isInternalPage()) return
    // A page of a site whose own integration serves the scheme for the pages it opens stays where it is: the address opens beside it.
    if (scoped !== undefined && !event.defaultPrevented && !isNavigationHeld(wc) && scoped(event.url)) {
      event.preventDefault()
      return
    }
    const target = loadTarget(event.url, gateway === undefined ? undefined : (url) => gateway.target(url))
    if (target.by === 'as-written') return
    // A prevented event does not stop this listener, and a load from here is
    // one the hold never sees.
    const refused = event.defaultPrevented || isNavigationHeld(wc)
    event.preventDefault()
    if (refused) return
    // The load stands in for the page's own, in the cookies it takes too (./page-started-load.ts).
    const from = topInitiatorUrl(event.initiator) ?? wc.getURL()
    if (target.by !== 'served') {
      gateway?.open(target.url, from)
      return
    }
    void wc.loadURL(target.url)
    loadForPage(wc, from, target.url)
  })
}
