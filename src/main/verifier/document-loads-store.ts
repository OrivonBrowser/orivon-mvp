// The one record of how each tab's document was served; every window's tabs read the same, as `failed-files-store.ts` has one for the files a tab could not load.
import type { WebContents } from 'electron'
import { DocumentLoads } from './document-loads.js'

export const documentLoads = new DocumentLoads<WebContents>((tab) => tab.session)

/** Whether the document `tab` shows at `origin` was sent over HTTPS by a server nothing checked, or chosen by a node's unproven word: its own document only, since another tab's decides nothing for it. */
export const uncheckedHttpsIn = (tab: WebContents, origin: string): boolean => {
  const shown = documentLoads.shown(tab)
  return shown?.origin === origin && shown.under === 'unchecked-https'
}
