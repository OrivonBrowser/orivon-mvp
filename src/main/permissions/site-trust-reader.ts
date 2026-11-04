// What this browser concludes about the page at an address: the observed trust (`../browsing/site-trust.ts`, pure) built from the loader's pin,
// the name's evidence and the developer overrides, then completed with the Web3 Score providers' verdict. `servedUnprotectedFor` stops at the
// observed trust, because a payment must not wait on a provider, and reads how the files of the document the asking tab shows were served before it
// reads the mount the site holds. Tied to Electron through the loader it is given.

import { originFromUrl } from '../../broker/policy/origin.js'
import type { PinRecord } from '../../broker/policy/pin.js'
import { servedByVerifier } from '../../loader/fetch/verifier-origin.js'
import type { Loader } from '../../loader/index.js'
import type { LoadedUnder } from '../../protocols/resolution/loaded-under.js'
import type { DeliveryLevel, PinCoverageEvidence } from '../../trust/delivery-ladder.js'
import type { MixedVerdict } from '../../trust/score-mix.js'
import type { ScoreLevel } from '../../trust/website-level.js'
import { placementOf } from '../browsing/site-home.js'
import { buildSiteLoading } from '../browsing/site-loading.js'
import { shownAt } from '../browsing/shown-name.js'
import { buildSiteTrust, providerIdFor, servedUnprotected, sourceCapOf, withProviderVerdict } from '../browsing/site-trust.js'
import type { SiteTrust, SourceLevelFor } from '../browsing/site-trust.js'
import type { SofteningFor } from '../consent/score-softening.js'
import type { NameEvidence } from '../verifier/name-evidence.js'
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
  readonly pinCoverageFor: (origin: string) => PinCoverageEvidence | undefined
  /** How a `.eth` name led to this origin's content; undefined for any other origin. */
  /** `webContentsId` names the tab that asked, whose own tunnel choice the read follows; without it the first tab showing the origin does. */
  readonly nameEvidenceFor: (origin: string, pin: PinRecord | null, servedFromCache: boolean, webContentsId?: number) => Promise<NameEvidence | undefined>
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
  /** Where the person chose each site loads from; without it nothing can be chosen. */
  readonly loadChoices?: LoadChoiceAccess
  /** The level of a source an installed integration brought, as the Web3 Score providers rate it; without it such a source counts as unrated. */
  readonly sourceLevelFor?: SourceLevelFor
  /** How the files of the document the tab `webContentsId` shows were served, as the verifier said on the answer to its page load (`../verifier/document-loads.ts`); undefined when nothing is known of it. Without it no document is known. */
  readonly documentLoadedUnder?: (webContentsId: number) => { readonly origin: string, readonly under: LoadedUnder } | undefined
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

export interface SiteTrustReader {
  readonly trustFor: (url: string) => Promise<SiteTrust | null>
  readonly servedUnprotectedFor: (url: string, webContentsId?: number) => Promise<boolean>
}

export function createSiteTrustReader (loaderOf: () => Loader | undefined, trustSources: SiteTrustSources): SiteTrustReader {
  /** What this browser observed of the page at `url`, before any Web3 Score provider is asked: the part of the trust that costs no waiting. Null for an address that has no origin or while the loader is not up. */
  async function observedTrust (url: string, webContentsId?: number): Promise<ObservedTrust | null> {
    const loader = loaderOf()
    const origin = originFromUrl(url)
    if (loader === undefined || origin === null) return null
    const [pin, published] = await Promise.all([loader.pinFor(origin), loader.ddocFor(origin)])
    const servedFromCache = (trustSources.isOriginPinnedSync ?? trustSources.isOriginServedFromCacheSync)(origin)
    const [name, localDevHash] = await Promise.all([
      trustSources.nameEvidenceFor(origin, pin, servedFromCache, webContentsId),
      pin === null ? trustSources.localDdocHashFor(origin) : undefined
    ])
    const trust = buildSiteTrust(
      origin, pin, servedFromCache, trustSources.pinCoverageFor(origin), published, Date.now(), name,
      trustSources.levelOverrideFor(origin), trustSources.deliveryOverrideFor(origin), localDevHash
    )
    return { loader, origin, pin, name, localDevHash, trust }
  }

  /**
   * Whether the document the tab shows may have been served by a plain HTTP server: it came over plain HTTP, or nothing is recorded of it. An app served from its
   * pin has no answer of the verifier to record, and its files are the pin's.
   */
  function documentUnprotected (origin: string, webContentsId: number | undefined): boolean {
    const document = webContentsId === undefined ? undefined : trustSources.documentLoadedUnder?.(webContentsId)
    if (document?.origin === origin) return document.under === 'unchecked-http'
    return !(trustSources.isOriginPinnedSync ?? trustSources.isOriginServedFromCacheSync)(origin)
  }

  return {
    async trustFor (url) {
      const observed = await observedTrust(url)
      if (observed === null) return null
      const { loader, origin, pin, name, localDevHash, trust } = observed
      const choices = trustSources.loadChoices
      const loading = name === undefined || choices === undefined ? undefined : buildSiteLoading(choices.get(origin), choices.order(), name, choices.installedRows?.())
      const judgedId = providerIdFor(trust)
      const { verdict, mix } = await trustSources.providerVerdictFor(judgedId, PROVIDER_WAIT_MS, origin)
      const at = shownAt(origin, judgedId, localDevHash !== undefined)
      const cap = await sourceCapOf(name?.loadedFrom, trustSources.sourceLevelFor, PROVIDER_WAIT_MS)
      return withProviderVerdict(loading === undefined ? trust : { ...trust, loading }, verdict, await placementOf(loader, origin, pin, trust.level.assessable, verdict, at, PROVIDER_WAIT_MS), mix, cap)
    },

    async servedUnprotectedFor (url, webContentsId) {
      const origin = originFromUrl(url)
      // The mount the site holds is made again as other tabs and pages ask, so it can say the files were checked about a document an unprotected mount served.
      if (origin !== null && servedByVerifier(origin) && documentUnprotected(origin, webContentsId)) return true
      const observed = await observedTrust(url, webContentsId)
      // Where the verifier serves the files and nothing is known of them, no one has checked them.
      if (origin !== null && servedByVerifier(origin) && observed?.name?.content === undefined) return true
      return servedUnprotected(observed?.trust ?? null)
    }
  }
}
