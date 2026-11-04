// The one record of how each tab's document was served; every window's tabs read the same, as `failed-files-store.ts` has one for the files a tab could not load.
import type { WebContents } from 'electron'
import { DocumentLoads } from './document-loads.js'

export const documentLoads = new DocumentLoads<WebContents>((tab) => tab.session)
