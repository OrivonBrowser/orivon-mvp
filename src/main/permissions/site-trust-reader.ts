// What this browser concludes about the page at an address: the observed trust (`../browsing/site-trust.ts`, pure) built from the loader's pin,
// the name's evidence and the developer overrides, then completed with the Web3 Score providers' verdict. `servedUnprotectedFor` stops at the
// observed trust, because a payment must not wait on a provider. When the tab that asked shows a document an unprotected mount served, the trust says so
// whatever the mount the site holds says by now, since that mount is made again as other tabs and pages ask; so does it for a document a web server over HTTPS
// sent that nothing checked, which is a server's word and nothing more. Tied to Electron through the loader it is given.

import { originFromUrl } from '../../broker/policy/origin.js'
import type { PinRecord } from '../../broker/policy/pin.js'
import { servedByVerifier } from '../../loader/fetch/verifier-origin.js'
import type { Loader } from '../../loader/index.js'
import type { DeliveryLevel, PinCoverageEvidence } from '../../trust/delivery-ladder.js'
import type { MarksLookup } from '../../trust/provider-marks.js'
import type { MixedVerdict } from '../../trust/score-mix.js'
import type { ScoreLevel } from '../../trust/website-level.js'
import { placementOf } from '../browsing/site-home.js'
import { buildSiteLoading } from '../browsing/site-loading.js'
import { shownAt } from '../browsing/shown-name.js'
import { buildSiteTrust, providerIdFor, servedUnprotected, sourceCapOfAll, unheldAnswerCap, withProviderVerdict } from '../browsing/site-trust.js'
import type { SiteTrust, SourceLevelFor } from '../browsing/site-trust.js'
import type { SofteningFor } from '../consent/score-softening.js'
import type { EvidenceRow, NameEvidence } from '../verifier/name-evidence.js'
import { UNNAMED_NODES, UNNAMED_NODES_ROW } from './address-answerers.js'
import type { UnprovenAnswer } from './address-answerers.js'
import type { LoadChoiceAccess } from './load-choice-access.js'

/** The loader-adjacent facts `../browsing/site-trust.js` needs but does not
 * read itself (its own header: pure, no `electron-serve.js` import) --
 * `isOriginServedFromCacheSync`/`pinCoverageFor` real implementations live
 * in `../../loader/electron/serve.js`; injected here, defaulted at the
 * real construction site (`../shell/window.ts`), so this controller stays
 * testable against a fake rather than a live Electron session. */
export interface SiteTrustSources {
  readonly isOriginServedFromCacheSync: (origin: string) => boolean
  /** Whether the origin's files are served from its pin; an app served from the verifier before its pin lands is in its own partition but not delivered from a cache. Defaults to `isOriginServedFromCacheSync`. */
  readonly isOriginPinnedSync?: (origin: string) => boolean
  /** Whether the origin is an app that runs in a partition of its own, which the person's extensions do not reach: an app the shell serves in the shared session is reached as any website is. Defaults to `isOriginServedFromCacheSync`. */
  readonly hasOwnPartition?: (origin: string) => boolean
  readonly pinCoverageFor: (origin: string) => PinCoverageEvidence | undefined
  /** How a `.eth` or `.og` name led to this origin's content; undefined for any other origin. */
  /**
   * `webContentsId` names the tab that asked, whose own tunnel choice the read follows; without it the first tab showing the origin does. `shownIn` is the tab whose
   * document the evidence is for, read for the scope it is in and the integration that served its document, never for a route.
   */
  readonly nameEvidenceFor: (origin: string, pin: PinRecord | null, servedFromCache: boolean, webContentsId?: number, shownIn?: number) => Promise<NameEvidence | undefined>
  /** A developer-only Website level override for this origin, or `undefined` (`../dev/score-levels.ts`). */
  readonly levelOverrideFor: (origin: string) => ScoreLevel | undefined
  /** Whether this origin's high-risk rows are shown softened (`../consent/score-softening.ts`); the developer override alone when absent. */
  readonly softeningFor?: SofteningFor
  /** The same, for the Delivery level. */
  readonly deliveryOverrideFor: (origin: string) => DeliveryLevel | undefined
  /** The bundle hash of the DDOC hash tree a local origin serves in developer mode (`../dev/local-ddoc.ts`). */
  readonly localDdocHashFor: (origin: string) => Promise<string | undefined>
  /** The chosen Web3 Score provider's verdict (`../browsing/score-provider-client.ts`). */
  readonly providerVerdictFor: (id: string | undefined, waitMs: number, origin?: string) => Promise<MixedVerdict>
  /** The marks the provider at an address publishes, as the browser holds them (`../browsing/provider-marks-lists.ts`); without it every verdict is drawn with Orivon's own marks. */
  readonly marksFor?: (address: string) => MarksLookup
  /** Where the person chose each site loads from; without it nothing can be chosen. */
  readonly loadChoices?: LoadChoiceAccess
  /** The level of a source an installed integration brought, as the Web3 Score providers rate it; without it such a source counts as unrated. */
  readonly sourceLevelFor?: SourceLevelFor
  /**
   * The integrations that answered the host of `origin` with the address of a server, as the tab `webContentsId` asked: its row, and the name the person reads it under. The page was loaded
   * from that server, so it is held to what those integrations are rated at. Empty for a host that was not answered so, and without it no page is.
   */
  readonly addressAnswerersFor?: (origin: string, webContentsId?: number) => readonly { readonly row: string, readonly name: string }[]
  /**
   * The nodes an address answer for the host of `origin` was proven through, as rows: the nodes the answering integration's own reads went through, which hold the page to what they are
   * rated at beside the integration's own row. Empty for a host that was not answered so or whose answer names none, and without it no page is held by one.
   */
  readonly addressProvedByFor?: (origin: string, webContentsId?: number) => readonly { readonly row: string, readonly name: string }[]
  /**
   * Whether the page at `origin` rests on an answer no integration is named for (`UnprovenAnswer`): an address answer with no row to name, or no decision at all for a name the
   * person's integrations take. The page is then held to the cap of a source nobody has rated, `undecided` only while the verifier knows nothing of what the origin serves. Without it no page is.
   */
  readonly unprovenAnswerFor?: (origin: string, webContentsId?: number) => UnprovenAnswer | undefined
  /**
   * Whether the registry row declares a code of a node (`readsThroughNodeFor`). A page loaded from a record that the name resolver of that row chose and that names no provider the resolver's
   * reads went through is held as one no node proved when it does; without it no row does.
   */
  readonly readsThroughNode?: (row: string) => boolean
  /**
   * Whether the document the tab `webContentsId` shows at `origin`, or the document of another tab of its session at that origin, was served by a plain HTTP mount nothing
   * checked, as the verifier said on its answers (`../verifier/document-loads.ts`). Without it no document is known to have been.
   */
  readonly documentServedUnprotected?: (webContentsId: number, origin: string) => boolean
  /**
   * Whether the document the tab `webContentsId` shows at `origin` was sent by a server nothing checked and that was not a plain HTTP one: the web server of a name's
   * `content.https` record, or what a node that does not prove its answers chose (`../verifier/document-loads.ts`). The tab's own document only. Without it no document is known to have been.
   */
  readonly documentServedUnchecked?: (webContentsId: number, origin: string) => boolean
}

/** How long the popover and shield wait on a provider before showing the lookup as under way. */
const PROVIDER_WAIT_MS = 3_000

/** What this browser observed of a page, before any Web3 Score provider is asked about it. */
interface ObservedTrust {
  readonly loader: Loader
  readonly origin: string
  readonly pin: PinRecord | null
  readonly name: NameEvidence | undefined
  readonly localDevHash: string | undefined
  readonly trust: SiteTrust
}

/** What the shield and the popover say of a server the mount no longer names. */
const UNNAMED_SERVER = 'the server that sent this page'

/** The evidence of a page whose document an unprotected mount served, for a mount the site holds that says otherwise: the server it names, if it names one, and the mount's own rows after. */
function servedOverPlainHttp (name: NameEvidence | undefined): NameEvidence {
  if (name?.content !== undefined && 'server' in name.content && !name.content.protected) return name
  const host = name?.content !== undefined && 'server' in name.content ? name.content.server : UNNAMED_SERVER
  const said: EvidenceRow = { term: 'This page was served', value: 'over plain HTTP by a server nothing checked, and the site loads another way now' }
  return {
    content: { source: 'live', server: host, protected: false },
    loadedFrom: name?.loadedFrom,
    plainHttp: true,
    nameProven: name?.nameProven ?? false,
    line: name?.line ?? 'This page was served over plain HTTP by a server nothing checked.',
    rows: [said, ...(name?.rows ?? [])]
  }
}

/** Whether the mount the site holds says its files were checked: a CID, a hash tree or a reported identity that no node's or name resolver's unproven word chose, loaded by a source that vouched for the bytes. A page an integration served for its scheme is never one: its bytes are the integration's word, whatever the document says. */
function mountChecked ({ content, loadedFrom }: NameEvidence): boolean {
  return content !== undefined && !('server' in content) && !('address' in content) && content.unprovenBy === undefined && (loadedFrom === undefined || loadedFrom.tone === 'ok')
}

/** The evidence of a page whose document a server over HTTPS sent, or a node's unproven word chose, that nothing checked, for a mount the site holds that says its files were: the server's word, which sits at Level 1 with the Web2 mark. */
function servedByServer (name: NameEvidence): NameEvidence {
  const said: EvidenceRow = { term: 'This page was served', value: 'by a source nothing checked, and the site loads another way now' }
  return { content: { source: 'live', server: UNNAMED_SERVER, protected: true }, loadedFrom: name.loadedFrom, nameProven: name.nameProven, line: name.line, rows: [said, ...name.rows] }
}

export interface SiteTrustReader {
  /** `webContentsId` is the tab the trust is shown for, whose document decides whether the Unprotected mark shows. */
  readonly trustFor: (url: string, webContentsId?: number) => Promise<SiteTrust | null>
  readonly servedUnprotectedFor: (url: string, webContentsId?: number) => Promise<boolean>
}

export function createSiteTrustReader (loaderOf: () => Loader | undefined, trustSources: SiteTrustSources): SiteTrustReader {
  /**
   * What this browser observed of the page at `url`, before any Web3 Score provider is asked: the part of the trust that costs no waiting. Null for an address that has no origin
   * or while the loader is not up. `webContentsId` names the tab whose document is shown; `ownRoute` makes the name's evidence follow that tab's own tunnel choice, which a payment
   * asks for and the shield does not.
   */
  async function observedTrust (url: string, webContentsId: number | undefined, ownRoute: boolean): Promise<ObservedTrust | null> {
    const loader = loaderOf()
    const origin = originFromUrl(url)
    if (loader === undefined || origin === null) return null
    const [pin, published] = await Promise.all([loader.pinFor(origin), loader.ddocFor(origin)])
    const servedFromCache = (trustSources.isOriginPinnedSync ?? trustSources.isOriginServedFromCacheSync)(origin)
    const [name, localDevHash] = await Promise.all([
      trustSources.nameEvidenceFor(origin, pin, servedFromCache, ownRoute ? webContentsId : undefined, webContentsId),
      pin === null ? trustSources.localDdocHashFor(origin) : undefined
    ])
    // The mount the site holds is made again as other tabs and pages ask, so it can say the files were checked about a document an unprotected mount served.
    const unprotectedDocument = webContentsId !== undefined && servedByVerifier(origin) && trustSources.documentServedUnprotected?.(webContentsId, origin) === true
    const serverDocument = webContentsId !== undefined && servedByVerifier(origin) && trustSources.documentServedUnchecked?.(webContentsId, origin) === true
    const trust = buildSiteTrust(
      origin, pin, servedFromCache, trustSources.pinCoverageFor(origin), published, Date.now(),
      unprotectedDocument ? servedOverPlainHttp(name) : serverDocument && name !== undefined && mountChecked(name) ? servedByServer(name) : name,
      trustSources.levelOverrideFor(origin), trustSources.deliveryOverrideFor(origin), localDevHash
    )
    return { loader, origin, pin, name, localDevHash, trust }
  }

  return {
    async trustFor (url, webContentsId) {
      const observed = await observedTrust(url, webContentsId, false)
      if (observed === null) return null
      const { loader, origin, pin, name, localDevHash, trust } = observed
      const choices = trustSources.loadChoices
      const loading = name === undefined || choices === undefined || name.loadedFrom?.protocol !== undefined ? undefined : buildSiteLoading(choices.get(origin), choices.order(), name, choices.installedRows?.())
      const judgedId = providerIdFor(trust)
      // The integrations that sent the name to the server's address, when one did: the page rests on them, and the source cap is theirs. For as long as the document shows, so
      // an answer the router forgets lifts no cap; one nothing names holds the page to the cap of an unrated source. A page loaded from a record rests on the name resolver
      // that chose the record as much as on the source that fetched its files, and is held to the lower of the two; a name a node answered rests on that node too, so the
      // node's rating holds the page as well, whichever node the person put above the others.
      const answerers = trustSources.addressAnswerersFor?.(origin, webContentsId) ?? []
      const addressProvedBy = trustSources.addressProvedByFor?.(origin, webContentsId) ?? []
      const resolver = answerers.length === 0 ? name?.resolvedBy : undefined
      const unproven = answerers.length === 0 ? trustSources.unprovenAnswerFor?.(origin, webContentsId) : undefined
      const unheld = unproven === 'address' || (unproven === 'undecided' && name?.content === undefined)
      // The integration a row asked for the page's bytes limits the page beside whatever limits the row, and the lowest limit wins. A row that read through an integration
      // is always one of them, beside an integration's address answer; any other row is, unless an address answer says what the page rests on. The name resolver that chose
      // the record a page was loaded from is one too, and the cap names the ones that hold the page lowest.
      const loadedFrom = name?.loadedFrom
      const bytesFrom = loadedFrom?.via
      const loadRow = loadedFrom !== undefined && (answerers.length === 0 || bytesFrom !== undefined) ? [loadedFrom] : []
      // A record a resolver that reads through nodes gave, and that names none, is the resolver's own cache: no node it read through is known, so it is held as a page no node proved.
      const unnamedReaders = resolver !== undefined && name?.readersUnnamed === true && trustSources.readsThroughNode?.(resolver.row) === true ? [{ row: UNNAMED_NODES_ROW, name: UNNAMED_NODES }] : []
      // The row whose word is the check of the page's bytes limits it as the row that served it does, whatever answered the name.
      const checkedBy = loadedFrom?.checkedBy
      const capping = [...answerers, ...addressProvedBy, ...(resolver === undefined ? [] : [resolver]), ...(name?.provedBy ?? []), ...(name?.readBy === undefined ? [] : [name.readBy]), ...unnamedReaders, ...loadRow, ...(bytesFrom === undefined ? [] : [bytesFrom]), ...(checkedBy === undefined ? [] : [checkedBy])]
      // Asked together, so a provider that cannot be reached costs one wait and not two.
      const [{ verdict, mix }, cap] = await Promise.all([
        trustSources.providerVerdictFor(judgedId, PROVIDER_WAIT_MS, origin),
        unheld ? unheldAnswerCap() : sourceCapOfAll(capping, trustSources.sourceLevelFor, PROVIDER_WAIT_MS, 'lowest')
      ])
      const at = shownAt(origin, judgedId, localDevHash !== undefined)
      const marks = verdict.status === 'judged' ? trustSources.marksFor?.(verdict.provider.address) : undefined
      const observedAndAnswered = answerers.length > 0 ? { ...trust, answeredBy: answerers.map((answerer) => answerer.name) } : resolver === undefined ? trust : { ...trust, answeredBy: [resolver.name], answeredByRecord: true as const }
      return withProviderVerdict(loading === undefined ? observedAndAnswered : { ...observedAndAnswered, loading }, verdict, await placementOf(loader, origin, pin, trust.level.assessable, verdict, at, PROVIDER_WAIT_MS), mix, cap, marks)
    },

    async servedUnprotectedFor (url, webContentsId) {
      const origin = originFromUrl(url)
      const observed = await observedTrust(url, webContentsId, true)
      // Where the verifier serves the files and nothing is known of them, no one has checked them.
      if (origin !== null && servedByVerifier(origin) && observed?.name?.content === undefined) return true
      return servedUnprotected(observed?.trust ?? null)
    }
  }
}
