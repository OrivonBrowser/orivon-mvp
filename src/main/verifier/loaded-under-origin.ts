// What the load of a site was, as a grant given while it is shown is recorded: the one place both the code grants and the Account (specific) grant read it.
import { webContents } from 'electron'
import type { GivenUnder } from '../../broker/grants/code-grant-storage.js'
import { servedByVerifier } from '../../loader/fetch/verifier-origin.js'
import { documentLoads } from './document-loads-store.js'
import type { ShownDocument } from './document-loads.js'
import { loadedUnder } from './name-evidence.js'
import { checkerWordCounts } from './reader-word.js'
import { siteProvenance, uncheckedSourceNow } from './verifier-subsystem.js'
import type { SiteProvenance } from '../../protocols/verifier-host/protocol.js'

/** The document the tab `id` shows at `origin`, or undefined when the tab shows none of that origin or nothing is known of it. */
function documentShownBy (id: number, origin: string): ShownDocument | undefined {
  const tab = webContents.fromId(id)
  if (tab === undefined || tab.isDestroyed()) return undefined
  const own = documentLoads.shown(tab)
  return own?.origin === origin ? own : undefined
}

/**
 * What a document the tab shows is recorded as: the word it loaded under, with one rule on top. `checked` is the strict record: a grant recorded `checked` is asked about again on every later load nobody checked, and one
 * recorded `unchecked-https` is waived over https (`held-code-grants.ts`'s `seenUnchecked`, `held-account-specific.ts`); the record gates nothing on the page that is showing. So a grant given while a document that loaded
 * under `unchecked-https` is shown is recorded `checked` whenever something vouches for its bytes at the grant. For a page of a claimed scheme, that is the integration that served it being free of the cap its rating puts on a
 * page when the document loaded (`uncappedAtLoad`, asked once, at the load) or now. For any other page, it is the reader that checked its bytes counting now (`underOf` of the mount's provenance): a reader rated Level 1 when
 * the page loaded and higher at the grant records `checked`. Only a grant given while nothing vouched for the bytes, at the load and at the grant, is waived. Any other load is as it was said.
 */
async function recordedUnder (document: ShownDocument, tab: number | undefined): Promise<GivenUnder> {
  if (document.under !== 'unchecked-https') return document.under
  if (document.uncappedAtLoad !== undefined && await document.uncappedAtLoad) return 'checked'
  if (document.servedBy === undefined && await readNow(document.origin, tab) === 'checked') return 'checked'
  return await recordedUnderNow(document.origin, document.under, document.servedBy?.row)
}

/** What the mount `origin` holds now says its load was (`underOf`: the reader's word counting at this moment), read for the tab that asked; undefined when the site holds none. */
async function readNow (origin: string, tab: number | undefined): Promise<GivenUnder | undefined> {
  const provenance = await siteProvenance(origin, undefined, tab)
  return provenance === null ? undefined : await underOf(provenance)
}

/** What a page of a claimed scheme is recorded as when no document of a tab is known: as the mount that serves it says now, since no load recorded anything. `served` is the integration that served it. */
async function recordedUnderNow (origin: string, under: GivenUnder, served: string | undefined): Promise<GivenUnder> {
  if (under !== 'unchecked-https' || served === undefined) return under
  return await uncheckedSourceNow()?.lowers(origin, served) === false ? 'checked' : under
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
 * What the load behind `provenance` was (`loadedUnder`), with the word of the reader that checked its bytes held to the rule `orivon.fetch` is held to: a reader the person's providers rate
 * Level 1 checked nothing, and its page loads under `unchecked-https`; one nobody has rated counts (`readerWordCounts`).
 */
async function underOf (provenance: SiteProvenance): Promise<GivenUnder> {
  const under = loadedUnder(provenance)
  return under === 'checked' && !(await checkerWordCounts(provenance)) ? 'unchecked-https' : under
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
  return provenance === null ? undefined : await recordedUnderNow(origin, await underOf(provenance), provenance.servedFrom?.source)
}

/**
 * The row of the integration that served the document the tab `tab` shows at `origin`, when a grant given on that page is recorded `unchecked-https` (`recordedUnder`): nothing vouched for its bytes at
 * the load or now. Undefined for every other page: one something checked, one that ran a file a plain HTTP server sent, one no claimed scheme's integration served, and a tab that shows none of `origin`.
 */
export async function uncheckedRowShown (origin: string, tab: number): Promise<string | undefined> {
  const shown = servedByVerifier(origin) ? documentShownBy(tab, origin) : undefined
  if (shown?.servedBy === undefined || await recordedUnder(shown, tab) !== 'unchecked-https') return undefined
  // A reader the scheme was read through may count by now, which the integration's own rating does not say.
  if (await readNow(origin, tab) === 'checked') return undefined
  return documentShownBy(tab, origin) === shown ? shown.servedBy.row : undefined
}
