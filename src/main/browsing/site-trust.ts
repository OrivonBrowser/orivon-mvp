// The site-info popover's Web3 Score page: the Website level this browser
// can observe (1 or 2; `../../trust/website-level.ts`), and beneath it the
// evidence it rests on. Pure -- no `electron`, and no `../../loader/electron-
// serve.js` import: the caller (../permissions/site-info-controller.ts)
// already reads `Loader.pinFor`, the loader's `isOriginServedFromCacheSync`/
// `pinCoverageFor` and the verifier's evidence for a `.eth` name, so this
// file takes what those return rather than reaching for them itself.
// Connections and operations stay unobserved: the broker keeps no
// connection log (`src/trust/README.md`). A Web3 Score provider's verdict is
// added afterwards by `withProviderVerdict`, judged, never observed.

import { deliveryLadder } from '../../trust/delivery-ladder.js'
import type { DeliveryLadderResult, DeliveryLevel, PinCoverageEvidence } from '../../trust/delivery-ladder.js'
import { ddocVerdict } from '../../trust/ddoc.js'
import type { DdocVerdict, PublishedTree } from '../../trust/ddoc.js'
import { displayedLevel, isContentAddressed, isScoreLevel, websiteLevel } from '../../trust/website-level.js'
import { UNRATED_SOURCE_LEVEL } from '../../trust/website-level.js'
import type { ScoreLevel, SourceCap, WebsiteLevel } from '../../trust/website-level.js'
import { evaluationListsNames, scoreIdOf } from '../../trust/score-provider.js'
import { NO_MARKS, lookOf } from '../../trust/provider-marks.js'
import type { MarksLookup } from '../../trust/provider-marks.js'
import type { ProviderLook } from '../../trust/provider-look.js'
import { domainBinding, judgedLevelCounts } from '../../trust/domain-binding.js'
import type { DomainBinding, HomeFacts } from '../../trust/domain-binding.js'
import { judgedLevelCountsAt, nameBinding } from '../../trust/name-binding.js'
import type { NameBinding, ShownAt } from '../../trust/name-binding.js'
import { originHost } from '../../trust/home-line.js'
import { canonicalContentId } from '../../standards/content-id.js'
import { UNREPLIED_ROW } from '../../protocols/verifier-host/protocol.js'
import type { ProviderVerdict } from '../../trust/score-provider.js'
import { NO_MIX } from '../../trust/score-mix.js'
import type { Mix, MixWarning } from '../../trust/score-mix.js'
import type { PinRecord } from '../../broker/policy/pin.js'
import type { EvidenceRow, LoadedFrom, NameEvidence } from '../verifier/name-evidence.js'
import type { SiteLoading } from './site-loading.js'

export type ConnectionState = 'secure' | 'insecure' | 'cached'

export interface SiteTrust {
  readonly connection: ConnectionState
  readonly level: WebsiteLevel
  readonly delivery: DeliveryLadderResult
  /** `undefined` when never pinned -- mirrors `delivery.evidence.pinned`, split out so a caller need not reach into delivery evidence for what is really identity, not a trust fact. */
  readonly pin: { readonly bundleHash: string, readonly version: string, readonly pinnedAt: number } | undefined
  /** The pinned bundle against the hash tree the site published with it (ADR-0029). */
  readonly ddoc: DdocVerdict
  /** How a `.eth` name led to this page's content; `undefined` for any other origin. */
  readonly name: { readonly line: string, readonly rows: readonly EvidenceRow[], readonly loadedFrom: LoadedFrom | undefined } | undefined
  /** What the person may choose about where this page loads from, and what they chose; present for a page the verifier serves. */
  readonly loading?: SiteLoading
  /** The web server a name's record sent this page from, when nothing but that server stands behind it. */
  readonly server: { readonly host: string, readonly protected: boolean } | undefined
  /** A developer-only override of the Website level (`../dev/score-levels.ts`), for previewing
   * Level 3/4 before a real Web3 Score provider exists. `undefined` outside developer mode, or
   * when this origin has none. Never folded into `level` above -- `level.level` stays exactly
   * what this browser observed. */
  readonly levelOverride: ScoreLevel | undefined
  /** What the Web3 Score provider whose level is shown said about this page's content identity; when none judged it, the most telling answer of the others. */
  readonly judged: ProviderVerdict
  /** What the providers the person has on say together: who agrees, what each said, and whether the first one in their order unlocks. */
  readonly mix: Mix
  /** `displayedLevel` is that provider's judged Level 3 or 4, not what this browser observed. */
  readonly judgedShown: boolean
  /**
   * How the provider whose verdict is counted here draws it (`../../trust/provider-marks.ts`): its restyle of the graded mark
   * and the mark its evaluation names. `undefined` when it draws nothing of its own, and whenever the level is not its
   * judgement: a developer override, a verdict counted at another address, or none at all. It changes how a mark looks and
   * nothing else: the shield, the level, what a mix unlocks and the cap a source puts on the page follow `displayedLevel`.
   */
  readonly look: ProviderLook | undefined
  /** The marks of the provider that judged this page are being asked for the first time: asking again soon gets its look. */
  readonly markPending: boolean
  /**
   * Where the evaluation counts this page, when it lists names (`../../trust/name-binding.ts`); `undefined`
   * when it lists none and the manifest decides (`binding` below), or when nothing was judged.
   */
  readonly nameBinding: NameBinding | undefined
  /** For an evaluation that lists no names: whether the manifest of this page's content names this address as its home (`../../trust/domain-binding.ts`). */
  readonly binding: DomainBinding
  /** The `domain` that manifest names, when it names one. */
  readonly homeDomain: string | undefined
  /** A provider judged this content, but not at this address, so none of its account (level, summary, operations, connections) is shown here. */
  readonly judgedElsewhere: boolean
  /** The manifest of this page's content was still being read; asking again soon gets the answer. */
  readonly homePending: boolean
  /** What the source that loaded this page lends it (`../../trust/website-level.ts`); `undefined` when no source is known to have loaded it. */
  readonly sourceCap: SourceCap | undefined
  /** The source's cap is why `displayedLevel` is lower than the page's own level. */
  readonly cappedBySource: boolean
  /** The integrations, by the names the person reads them under, that answered this page's name: with the address of the server it was loaded from, or (`answeredByRecord`) with the record its files were loaded from; absent for a page no integration answered. */
  readonly answeredBy?: readonly string[]
  /** `answeredBy` names the one name resolver that chose the record this page was loaded from, and no integration sent the name to a server. */
  readonly answeredByRecord?: true
  /** `level.level`, a judged level over it, or `levelOverride` -- what every surface should
   * actually show (`../../trust/website-level.js`'s `displayedLevel`). */
  readonly displayedLevel: ScoreLevel
  /** The same override mechanism, for the Delivery level (`../../trust/delivery-ladder.js`). */
  readonly deliveryOverride: DeliveryLevel | undefined
  /** `delivery.level`, or `deliveryOverride` when one exists. */
  readonly displayedDelivery: DeliveryLevel
}

/** The toolbar shield's own IPC reply -- the smallest slice of `SiteTrust` it needs, so the
 * chrome view never has to reach into the full popover payload (evidence rows, pin details) it
 * has no use for. `overridden`/`deliveryOverridden` let the shield's tooltip name a developer
 * override rather than presenting it as observed (ADR-0006). */
export interface Web3Score {
  readonly level: ScoreLevel
  readonly overridden: boolean
  /** The provider whose judgement `level` is, when it is one. */
  readonly judgedBy: string | undefined
  /** The other providers that judged another level than the one `judgedBy` gave; empty unless `judgedBy` is set. */
  readonly disagreeing: readonly { readonly by: string, readonly level: number }[]
  /** What any provider the person has on warns this page of, each named by the provider; empty when none does. */
  readonly warnings: readonly MixWarning[]
  /** The provider was still being asked; asking again soon gets its answer. */
  readonly pending: boolean
  /** A provider is still being asked and may yet warn. */
  readonly asking: boolean
  readonly delivery: DeliveryLevel
  readonly deliveryOverridden: boolean
  /** The name of the source whose own level lowers `level`, when one does. */
  readonly cappedBy?: string | undefined
  /** The level rests on a DDOC counted only because a local origin is running in developer mode. */
  readonly localDev: boolean
  /** The level is the one this browser observed (2) and no provider has judged the page, or one has and the source that loaded it is still being rated: its mark reads "Web?", not "Web2.5". */
  readonly unscored: boolean
  /** No Web3 Score provider is chosen, so no score is coming: the tooltip says so instead of "yet". */
  readonly noProvider: boolean
  /** The provider was asked and did not answer (and nothing it said earlier is kept): the tooltip says so instead of "no score yet", and the shield asks again later. */
  readonly unreachable: boolean
  /** How the provider that judged the page draws its verdict; absent when it draws nothing of its own. Never set for Web?, Unprotected or an observed level. */
  readonly look?: ProviderLook
  /** The provider's marks are being asked for the first time, so the mark is drawn with Orivon's own until they arrive. */
  readonly markPending: boolean
  /** The page came over plain HTTP from `server`, with nothing checking it: the mark reads "Unprotected". */
  readonly unprotected: boolean
  /** The host of the web server the page came from, when it did. */
  readonly server: string | undefined
  /** When `unreachable`, how soon asking again is worth it: later on a slow route. Absent otherwise. */
  readonly retryMs?: number
}

export function web3Score (trust: SiteTrust | null): Web3Score | null {
  if (trust === null) return null
  const overridden = trust.levelOverride !== undefined
  const sourceCapPending = trust.sourceCap?.pending === true && trust.cappedBySource
  return {
    level: trust.displayedLevel,
    overridden,
    cappedBy: trust.cappedBySource && !sourceCapPending ? trust.sourceCap?.source : undefined,
    judgedBy: trust.judgedShown && trust.judged.status === 'judged' ? trust.judged.provider.name : undefined,
    disagreeing: trust.judged.status === 'judged' && !overridden && (trust.judgedShown || trust.mix.shown?.level === trust.displayedLevel) ? trust.mix.disagreeing : [],
    warnings: trust.mix.warnings,
    pending: trust.judged.status === 'pending' || trust.mix.pendingFirst || trust.homePending || sourceCapPending,
    asking: trust.mix.providers.some((p) => p.says === 'asking'),
    delivery: trust.displayedDelivery,
    deliveryOverridden: trust.deliveryOverride !== undefined,
    localDev: trust.ddoc.status === 'local-dev',
    ...(trust.look !== undefined && { look: trust.look }),
    markPending: trust.markPending,
    unscored: !overridden && trust.displayedLevel === 2 && (trust.judged.status !== 'judged' || sourceCapPending),
    unprotected: !overridden && trust.displayedLevel === 1 && trust.server?.protected === false,
    server: trust.server?.host,
    noProvider: trust.judged.status === 'off',
    unreachable: trust.judged.status === 'unreachable',
    ...(trust.judged.status === 'unreachable' && trust.judged.retryMs !== undefined && { retryMs: trust.judged.retryMs })
  }
}

/**
 * Whether the files of the page came from a web server over plain HTTP with nothing checking them: the page the Unprotected mark stands on, whatever
 * level the page is shown at, since a developer's override of the level changes what is shown and not what anyone on the path could have written.
 * A page whose files were checked against hashes its name gave is never one, over whichever transport they came, and a server over HTTPS is not either:
 * it is unchecked, and it is served in a way the network cannot alter.
 */
export function servedUnprotected (trust: SiteTrust | null): boolean {
  return trust?.server?.protected === false
}

/**
 * `connection` is `cached` for a cached app, which is neither claim (ADR-0007). Otherwise it is `insecure` for
 * an origin that is not `https://`, and for a page the verifier fetched over plain HTTP under an `https://` name
 * (`NameEvidence.plainHttp`), whatever checked its files afterwards: a DDOC tree vouches for the files, not for
 * who could read or change them on the way. `origin` is the same canonical form `originFromUrl` produces.
 *
 * `currentFetchMatchesPin` is always `null`: this function runs against an
 * ALREADY-SERVED tab, with no live fetch in progress to compare against
 * the pin -- that comparison already happened, once, when the bundle was
 * installed or last served (`decideAndRoute`/`serve/verify.ts`). Claiming
 * a match here would be a guess dressed as an observation, exactly what
 * ADR-0006 exists to prevent. `pinHasChanged` is always `false`: `PinRecord`
 * keeps no history of a prior hash, so there is nothing here to claim
 * either way -- callers must not render this field (no rung reads it; see
 * `deliveryLadder` in `delivery-ladder.js`).
 *
 * `levelOverride`/`deliveryOverride` come from `../dev/score-levels.ts`, and
 * `localDevHash` from `../dev/local-ddoc.ts`, read by the caller so this
 * function stays free of `devModeEnabled()` -- matching every other optional
 * fact here, supplied rather than fetched.
 */
export function buildSiteTrust (
  origin: string,
  pin: PinRecord | null,
  servedFromCache: boolean,
  pinCoverage: PinCoverageEvidence | undefined,
  published: PublishedTree | undefined,
  now: number,
  name?: NameEvidence,
  levelOverride?: ScoreLevel,
  deliveryOverride?: DeliveryLevel,
  localDevHash?: string
): SiteTrust {
  const connection: ConnectionState = servedFromCache ? 'cached' : name?.plainHttp === true || !origin.startsWith('https://') ? 'insecure' : 'secure'

  const delivery = deliveryLadder({
    everPinned: pin !== null,
    pinnedAt: pin?.pinnedAt ?? null,
    now,
    deliveryMethod: servedFromCache ? 'served-from-pinned-cache' : 'fetched-each-load',
    currentFetchMatchesPin: null,
    pinHasChanged: false,
    addressIsContentAddressed: isContentAddressed(name?.content),
    nameResolvedTrustlessly: name?.nameProven ?? false,
    // Omitted, never set to `undefined`, when there is none to report --
    // `exactOptionalPropertyTypes` treats those as different things for an
    // optional-alone field, and `DeliveryHistoryInput.pinCoverage` is one.
    ...(pinCoverage !== undefined ? { pinCoverage } : {})
  })

  const ddoc = ddocVerdict(pin, published, localDevHash !== undefined)
  const level = websiteLevel(name?.content, ddoc, pin?.bundleHash ?? localDevHash, servedFromCache)
  return {
    connection,
    level,
    delivery,
    pin: pin === null ? undefined : { bundleHash: pin.bundleHash, version: pin.version, pinnedAt: pin.pinnedAt },
    ddoc,
    name: name === undefined ? undefined : { line: name.line, rows: name.rows, loadedFrom: name.loadedFrom },
    server: name?.content !== undefined && 'server' in name.content ? { host: name.content.server, protected: name.content.protected } : undefined,
    levelOverride,
    sourceCap: undefined,
    cappedBySource: false,
    judged: { status: 'off' },
    mix: NO_MIX,
    judgedShown: false,
    look: undefined,
    markPending: false,
    nameBinding: undefined,
    binding: 'not-applicable',
    homeDomain: undefined,
    judgedElsewhere: false,
    homePending: false,
    displayedLevel: displayedLevel(level.level, levelOverride),
    deliveryOverride,
    displayedDelivery: deliveryOverride ?? delivery.level
  }
}

/**
 * The level the Web3 Score providers rate the source of a row at, asking them for at most `waitMs`; `not rated` when none has. `pending` when the first
 * provider in the order is still being asked about it for the first time, so what it says may yet lift the page: asking again soon gets it.
 */
export type SourceLevelFor = (row: string, waitMs: number) => Promise<{ readonly level: ScoreLevel, readonly by: string } | 'not rated' | 'pending'>

/** What `SourceLevelFor` answers: the providers' rating of a source, none, or still being asked. */
export type SourceRating = Awaited<ReturnType<SourceLevelFor>>

/** What a source called `source` lends a page, given how the providers rate it: the one reading of a rating that every surface shares. */
export function sourceCapFrom (source: string, rating: SourceRating): SourceCap {
  if (rating === 'pending') return { level: UNRATED_SOURCE_LEVEL, source, rated: false, pending: true }
  return rating === 'not rated'
    ? { level: UNRATED_SOURCE_LEVEL, source, rated: false }
    : { level: rating.level, source, rated: true, by: rating.by }
}

/**
 * What the source that loaded a page lends it: the level a Web3 Score provider rated the integration behind its row at, or no more than Level 2 when
 * nobody has (`../../trust/website-level.ts`). A source Orivon ships and one an installed integration brought are held to this alike.
 */
export async function sourceCapOf (loaded: Pick<LoadedFrom, 'row' | 'name'> | undefined, levelFor: SourceLevelFor | undefined, waitMs: number): Promise<SourceCap | undefined> {
  if (loaded === undefined) return undefined
  // A record main could not tie to a row it replied for: no rating of any row applies to it, so it lends no more than Level 1 and no provider is asked.
  if (loaded.row === UNREPLIED_ROW) return { level: 1, source: loaded.name, rated: false }
  return sourceCapFrom(loaded.name, levelFor === undefined ? 'not rated' : await levelFor(loaded.row, waitMs).catch(() => 'not rated' as const))
}

/** What the cap of a page that rests on an integration's answer this browser no longer holds calls its source. */
export const UNHELD_ANSWER_SOURCE = 'an integration whose answer this browser no longer holds'

/**
 * What a page lends itself when it came through an integration's answer that nothing names any more: no more than a source nobody has rated lends, whichever integration
 * gave the answer and whatever a provider may rate it, since the page cannot be held to a rating it has no integration for.
 */
export const unheldAnswerCap = (): SourceCap => sourceCapFrom(UNHELD_ANSWER_SOURCE, 'not rated')

/**
 * What several integrations lend together: the lowest of their caps, so that no integration the page may rest on is rated higher than the page is shown. A row given twice is asked once.
 * Not rated when any of them is not, and pending while any it names is. `naming` says whom the cap is named for: `each` for a page that came from one of them and the answer
 * does not say which, so that every integration it may rest on is named; `lowest` for a page that rests on all of them (a resolver and the source that fetched its files), so
 * that only the ones rated at the level that holds the page are, and a resolver rated above the source that binds is not blamed for it.
 */
export async function sourceCapOfAll (loaded: ReadonlyArray<Pick<LoadedFrom, 'row' | 'name'>>, levelFor: SourceLevelFor | undefined, waitMs: number, naming: 'each' | 'lowest' = 'each'): Promise<SourceCap | undefined> {
  const once = loaded.filter((source, at) => loaded.findIndex((other) => other.row === source.row) === at)
  const caps = (await Promise.all(once.map(async (source) => await sourceCapOf(source, levelFor, waitMs)))).filter((cap): cap is SourceCap => cap !== undefined)
  const [first, ...rest] = caps
  if (first === undefined) return undefined
  if (rest.length === 0) return first
  const lowest = caps.reduce((low, cap) => cap.level < low.level ? cap : low)
  const named = naming === 'lowest' ? caps.filter((cap) => cap.level === lowest.level) : caps
  const rated = named.every((cap) => cap.rated)
  return {
    level: lowest.level,
    source: named.map((cap) => cap.source).join(' and '),
    rated,
    ...(rated && lowest.by !== undefined ? { by: lowest.by } : {}),
    ...(named.some((cap) => cap.pending === true) ? { pending: true } : {}),
    ...(naming === 'lowest' && named.length > 1 ? { plural: true as const } : {})
  }
}

/** The page's content identity, in the form a Web3 Score provider files it under, when DDOC holds:
 * a judged level describes the files an identifier names, and only Level 2 shows those were served. */
export function providerIdFor (trust: SiteTrust): string | undefined {
  const { level, assessable } = trust.level
  if (level !== 2 || assessable === undefined) return undefined
  // A root reached through IPNS or a DNSLink can be a CIDv0; a provider files CIDs as v1.
  const value = assessable.kind === 'cid' ? canonicalContentId(assessable.value) : assessable.value
  return value === undefined ? undefined : scoreIdOf({ kind: assessable.kind, value })
}

/** What the page's own manifest says about where it lives: its binding at this origin, and the name it gives. */
export interface Home {
  readonly binding: DomainBinding
  readonly domain: string | undefined
  /** The manifest was still being read. */
  readonly pending?: boolean
}

export function homeAt (origin: string, facts: HomeFacts, pending = false): Home {
  return { binding: domainBinding(originHost(origin), facts), domain: facts.kind === 'app' ? facts.domain : undefined, pending }
}

/**
 * What decides whether a judged level counts at this page. An evaluation that lists names counts
 * at those names and at the content's own address, and a local origin in developer mode counts
 * under either rule: `names`, with where the page is shown. An evaluation that lists none keeps
 * the manifest's `domain` (ADR-0056): `home`.
 */
export type Placement =
  | { readonly rule: 'names', readonly at: ShownAt }
  | { readonly rule: 'home', readonly home: Home }

/** Whether `verdict` is a judged evaluation that lists names. */
export function listsNames (verdict: ProviderVerdict): boolean {
  return verdict.status === 'judged' && evaluationListsNames(verdict.evaluation)
}

/**
 * A judged level counts only where `placement` allows it. Where it does not, the verdict stays
 * on the trust for the page to explain, and the displayed level is what this browser observed.
 * `judged` is the verdict of the provider whose level the mix shows (`../../trust/score-mix.ts`).
 */
export function withProviderVerdict (trust: SiteTrust, judged: ProviderVerdict, placement: Placement, mix: Mix = NO_MIX, sourceCap?: SourceCap, marks: MarksLookup = NO_MARKS): SiteTrust {
  const judgedLevel = judged.status === 'judged' ? judged.evaluation.trustlessity.level : undefined
  const names = judged.status === 'judged' ? judged.evaluation.names : []
  const bound = placement.rule === 'names' ? nameBinding(names, placement.at) : undefined
  const counted = bound !== undefined ? judgedLevelCountsAt(bound) : placement.rule === 'home' && judgedLevelCounts(placement.home.binding)
  const uncapped = displayedLevel(trust.level.level, trust.levelOverride, counted ? judgedLevel : undefined)
  const shown = displayedLevel(trust.level.level, trust.levelOverride, counted ? judgedLevel : undefined, sourceCap)
  const observedOrOverride = displayedLevel(trust.level.level, trust.levelOverride)
  const home = placement.rule === 'home' ? placement.home : undefined
  // The provider draws only a verdict that counts at this address and that nothing overrode: a level this browser observed
  // is drawn with Orivon's own marks.
  const drawnLevel = judged.status === 'judged' && counted && trust.levelOverride === undefined && judgedLevel !== undefined && isScoreLevel(judgedLevel) ? judgedLevel : undefined
  const look = drawnLevel !== undefined && judged.status === 'judged' ? lookOf(judged.provider.name, marks.marks, judged.evaluation.mark, drawnLevel, shown) : undefined
  return {
    ...trust,
    judged,
    mix,
    judgedShown: shown !== observedOrOverride,
    look,
    markPending: drawnLevel !== undefined && marks.pending,
    sourceCap,
    cappedBySource: shown < uncapped,
    judgedElsewhere: judged.status === 'judged' && !counted &&
      (placement.rule === 'names' || displayedLevel(trust.level.level, trust.levelOverride, judgedLevel) !== observedOrOverride),
    nameBinding: judged.status === 'judged' ? bound : undefined,
    binding: home?.binding ?? 'not-applicable',
    homeDomain: home?.domain,
    homePending: home?.pending === true,
    displayedLevel: shown
  }
}
