// What the load of a site was, as a grant given while it is shown is recorded: the one place both the code grants and the Account (specific) grant read it.
import { webContents } from 'electron'
import type { GivenUnder } from '../../broker/grants/code-grant-storage.js'
import { servedByVerifier } from '../../loader/fetch/verifier-origin.js'
import { documentLoads } from './document-loads-store.js'
import { loadedUnder } from './name-evidence.js'
import { siteProvenance } from './verifier-subsystem.js'

/** Whether the document the tab `id` shows at `origin`, or one shown by another tab of its session, was served by a plain HTTP server nothing checked. */
function documentServedOverPlainHttp (id: number, origin: string): boolean {
  const tab = webContents.fromId(id)
  return tab !== undefined && !tab.isDestroyed() && documentLoads.uncheckedHttpIn(tab, origin)
}

/**
 * Whether Orivon checked the files of `origin`'s page, or undefined for a site the verifier does not serve (a grant then records no load). `tab` is the web contents id of the
 * tab that asked: when the document it shows was served over plain HTTP the answer is that, whatever the mount the site holds says by now, since that mount is made again as other
 * tabs and pages ask. A tab with no record of its document, and a call that names no tab, are read by the mount.
 */
export async function loadedUnderOrigin (origin: string, tab?: number): Promise<GivenUnder | undefined> {
  if (!servedByVerifier(origin)) return undefined
  if (tab !== undefined && documentServedOverPlainHttp(tab, origin)) return 'unchecked-http'
  const provenance = await siteProvenance(origin)
  return provenance === null ? undefined : loadedUnder(provenance)
}
