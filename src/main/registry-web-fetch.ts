// The published slot behind the pages the browser reads for integrations: read by what forgets a site's data and the history, and by the bug report; written
// once by the standards' installer. A reader asks `webFetchSlot.get(ctx)` and treats `undefined` as nothing read. Tied to Electron through the context type;
// imports nothing from electron at runtime.
import type { SubsystemContext } from './registry.js'
import type { WebFetch } from './standards/web-fetch/web-fetch-provider.js'
import { createPublishedSlot } from './published-slot.js'

export const webFetchSlot = createPublishedSlot<WebFetch>('webFetch', 'a second one would keep a second list of the websites the person allowed, so an answer forgotten from one would still be kept by the other')

/** The one sanctioned way to set the page reader of a context -- see `publishBroker`'s own doc; same guarantee, same reason. */
export function publishWebFetch (ctx: SubsystemContext, webFetch: WebFetch): void {
  webFetchSlot.publish(ctx, webFetch)
}
