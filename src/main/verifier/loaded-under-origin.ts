// What the load of a site was, as a grant given while it is shown is recorded: the one place both the code grants and the Account (specific) grant read it.
import { webContents } from 'electron'
import type { GivenUnder } from '../../broker/grants/code-grant-storage.js'
import type { ContentAddress } from '../../broker/policy/pin.js'
import { servedByVerifier } from '../../loader/fetch/verifier-origin.js'
import { documentLoads } from './document-loads-store.js'
import type { ShownDocument } from './document-loads.js'
import { loadedUnder } from './name-evidence.js'
import { siteProvenance } from './verifier-subsystem.js'
import { unprovenFirstHop } from '../../protocols/resolution/loaded-under.js'
import type { SiteProvenance } from '../../protocols/verifier-host/protocol.js'

/** The document the tab `id` shows at `origin`, or undefined when the tab shows none of that origin or nothing is known of it. */
function documentShownBy (id: number, origin: string): ShownDocument | undefined {
  const tab = webContents.fromId(id)
  if (tab === undefined || tab.isDestroyed()) return undefined
  const own = documentLoads.shown(tab)
  return own?.origin === origin ? own : undefined
}

/**
 * Whether what served the mount behind `provenance` is an installed integration: any row but a web server's own `https` and `http`. A claimed scheme's mount names its integration's row.
 */
function servedByIntegration (provenance: SiteProvenance): boolean {
  const row = provenance.servedFrom?.source
  return row !== undefined && row !== 'https' && row !== 'http'
}

/**
 * What a document the tab shows is recorded as: the word it loaded under, with one rule on top. `checked` is the strict record: a grant recorded `checked` is asked about again on every later load nobody checked, and one
 * recorded `unchecked-https` is waived over https (`held-code-grants.ts`'s `seenUnchecked`, `held-account-specific.ts`); the record gates nothing on the page that is showing. A page an installed integration served is never
 * held back, so a grant given on one over https is recorded `checked`, and a later load of the same site from its own web server asks about it. So is a grant given while the site's mount says `checked` by now. Any other
 * load is as it was said.
 */
async function recordedUnder (document: ShownDocument, tab: number | undefined): Promise<GivenUnder> {
  if (document.under !== 'unchecked-https') return document.under
  if (document.servedBy !== undefined) return 'checked'
  const provenance = await siteProvenance(document.origin, undefined, tab)
  return provenance === null ? document.under : recordedOfMount(provenance, document.under)
}

/** `under` as a grant records it, given the mount the site holds: see `recordedUnder`. */
function recordedOfMount (provenance: SiteProvenance, under: GivenUnder): GivenUnder {
  return under === 'unchecked-https' && (servedByIntegration(provenance) || loadedUnder(provenance) === 'checked') ? 'checked' : under
}

/**
 * Whether the document the tab `id` shows at `origin`, or one another tab of its session shows there, was served by a plain HTTP mount nothing checked: the rule the payment gate
 * and the re-ask of a grant at its use share. A call that names no tab, or a tab that is gone, is not.
 */
export function onPlainHttp (origin: string, id: number | undefined): boolean {
  if (id === undefined) return false
  const tab = webContents.fromId(id)
  return tab !== undefined && !tab.isDestroyed() && documentLoads.uncheckedHttpIn(tab, origin)
}

/**
 * Whether Orivon checked the files of `origin`'s page, or undefined for a site the verifier does not serve (a grant then records no load). `tab` is the web contents id of the
 * tab that asked: the answer is how the document it shows was served, whatever the mount the site holds says by now, since that mount is made again as other tabs and pages ask.
 * A document another tab of the session shows decides nothing here. A tab with no record of its document, and a call that names no tab, are read by the mount.
 */
export async function loadedUnderOrigin (origin: string, tab?: number): Promise<GivenUnder | undefined> {
  if (!servedByVerifier(origin)) return undefined
  const shown = tab === undefined ? undefined : documentShownBy(tab, origin)
  if (shown !== undefined) return await recordedUnder(shown, tab)
  const provenance = await siteProvenance(origin, undefined, tab)
  return provenance === null ? undefined : recordedOfMount(provenance, loadedUnder(provenance))
}

/**
 * Whether the page the tab `id` shows at `origin` is the site's own as far as this browser can tell: its name was proven, and an installed integration read its files or they were checked
 * against hashes. A web server that answers under the name, and a name some node only said, are not. A document that has not committed yet is read by the mount, and a site the verifier
 * does not serve is never one. The verifier forgets a mount nothing asks for, as an app served from its pin asks for none: `pinned` then says whether the pin is such a page.
 */
export async function loadedAsNamed (origin: string, id: number | undefined, pinned: () => Promise<boolean>): Promise<boolean> {
  if (!servedByVerifier(origin)) return false
  const shown = id === undefined ? undefined : documentShownBy(id, origin)
  if (shown?.under === 'unchecked-http') return false
  const provenance = await siteProvenance(origin, undefined, id)
  if (provenance === null) return shown === undefined && await pinned()
  return unprovenFirstHop(provenance.pointers) === undefined && (servedByIntegration(provenance) || loadedUnder(provenance) === 'checked')
}

/** Whether a pin's files came from a proven name: they are kept by their hashes, so what the name said when they were installed is what is left to ask. */
export const pinnedFromProvenName = (content: ContentAddress | undefined): boolean =>
  content !== undefined && content.answeredBy?.proven !== false && content.resolver?.proven !== false
