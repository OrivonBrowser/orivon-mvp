// The one record of how each tab's document was served; every window's tabs read the same, as `failed-files-store.ts` has one for the files a tab could not load.
import { webContents } from 'electron'
import type { WebContents } from 'electron'
import { claimedPageOf } from './claimed-page.js'
import { DocumentLoads } from './document-loads.js'
import type { ServingIntegration } from './document-loads.js'

/** The integration the address table names for the claimed scheme `url` is a page of, now; none for any other address. */
function servingNow (url: string): ServingIntegration | undefined {
  const claim = URL.canParse(url) ? claimedPageOf(new URL(url).hostname)?.claim : undefined
  return claim === undefined ? undefined : { row: claim.by.row, name: claim.by.name }
}

export const documentLoads = new DocumentLoads<WebContents>((tab) => tab.session, servingNow)

/** Whether the document `tab` shows at `origin` was sent over HTTPS by a server nothing checked, or chosen by a node's unproven word: its own document only, since another tab's decides nothing for it. */
export const uncheckedHttpsIn = (tab: WebContents, origin: string): boolean => {
  const shown = documentLoads.shown(tab)
  return shown?.origin === origin && shown.under === 'unchecked-https'
}

/** The integration that served the document the tab `id` shows at `origin`, when it shows one of that origin that a claimed scheme's integration served. */
export function documentServedBy (id: number, origin: string): ServingIntegration | undefined {
  const tab = webContents.fromId(id)
  const shown = tab === undefined || tab.isDestroyed() ? undefined : documentLoads.shown(tab)
  return shown?.origin === origin ? shown.servedBy : undefined
}
