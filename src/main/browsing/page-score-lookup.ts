// What `orivon.trust.websiteScore` answers: the Web3 Score providers the person has on, mixed, asked about the content an
// address names, for a page that holds the `trust.score` grant (docs/architecture/web3-score-provider.md, ADR-0058).
// The grant is the broker's check; this is what runs once it holds. A judged level counts only where the
// shield would count it: at a name the evaluation lists or at the content's own address
// (ADR-0147-a-web3-score-counts-only-at-the-names-its-evaluation-lists), and, for an evaluation that lists no
// names, where the content's manifest names the host (ADR-0056). Nothing here is shared with the
// shell's own provider lookups or with another caller, see README.md's Design notes.
import { fail } from '../../broker/errors.js'
import { createTokenBucketLimiter } from '../../broker/transport/token-bucket.js'
import { ADDRESSES } from '../../protocols/address.js'
import { canonicalContentId } from '../../standards/content-id.js'
import { evaluationListsNames, scoreIdOf } from '../../trust/score-provider.js'
import type { ProviderVerdict } from '../../trust/score-provider.js'
import { lookOf } from '../../trust/provider-marks.js'
import type { MarksLookup } from '../../trust/provider-marks.js'
import { isScoreLevel } from '../../trust/website-level.js'
import { judgedLevelCounts } from '../../trust/domain-binding.js'
import { judgedLevelCountsAt, nameBinding } from '../../trust/name-binding.js'
import type { ShownAt } from '../../trust/name-binding.js'
import type { ManifestAtRoot } from '../../loader/fetch/manifest-at-root.js'
import type { WebsiteScore } from '../../contracts/index.js'
import { createMixedScoreClient } from './mixed-score-client.js'
import type { MixedScoreClient, MixedScoreDeps } from './mixed-score-client.js'
import { identifierOf, neutralMark } from './page-mark.js'
import { MARK_LIMITS } from '../../contracts/mark.js'
import type { PageMark } from './page-mark.js'
import { contentOfAddress, originOfContentId } from './scheme-content.js'
import type { SchemeContent, SpellAddress } from './scheme-content.js'
import { readHomeAtRoot } from './site-home.js'
import { shownAt } from './shown-name.js'
import { readingAs } from '../route/read-way.js'
import type { ReadWay } from '../route/read-way.js'
import { isTunnelKind } from '../route/route-state.js'

/** Explore asks about some sixty sites on one load. */
export const PAGE_LOOKUP_CAPACITY = 128
const PAGE_LOOKUP_REFILL_PER_SECOND = 2
const MAX_CALLERS = 16
const MAX_ADDRESS_CHARS = 2048
/** Longer than the shield waits: a page asks about many sites at once, and a read that is still under way is shared by the next ask. */
const HOME_WAIT_MS = 5_000
/** An address of a scheme: its scheme in any case, and its name, which ends at a path, a query or a fragment. */
const SCHEME_ADDRESS = /^([a-z][a-z0-9]{0,30}):\/\/([^/?#\s]+)/i
const BARE_ADDRESS = /^([^:/?#\s]+)(?:[/?#]|$)/

export interface PageScoreDeps extends MixedScoreDeps {
  /** `way`: how the page that asks leaves, by its tunnel or directly, whatever tab shows its address besides; undefined when no page asks. */
  readonly fetchJson: (url: string, origin?: string, way?: ReadWay) => ReturnType<MixedScoreDeps['fetchJson']>
  /** The content CID the name or address `host` names now, resolved as a tab's load resolves it, in `partition`, without the record an installed site pinned: for content that moves under one address (a feed) the content it stands at now; undefined or a throw when it does not resolve or no reader checked it. */
  readonly resolveNameContent: (host: string, partition: string) => Promise<string | undefined>
  /** How the integration serving a scheme spells a name, asked for the page at `partition` (`verifierCanonical`); undefined when it refuses, fails or does not answer in time. Asked only for a spelling that is no content id's own. */
  readonly canonicalName: SpellAddress
  /** The manifest of the content `cid` names, read through `origin` (`Loader.manifestAt`), only for an evaluation that lists no names; the shield reads it the same way. */
  readonly manifestAt: (origin: string, cid: string) => Promise<ManifestAtRoot>
  /** Whether `caller` is an app or website the person routed (a page in a tunnel's profile is routed whatever this says): its lookups go through its route, and the two reads that cannot (the verifier resolving a name, the loader reading a manifest from a gateway) do not happen. */
  readonly routedCaller?: (caller: string) => boolean
  /** The marks the provider at an address publishes, as the browser holds them; without it a mark is drawn with Orivon's own look. */
  readonly marksFor?: (address: string) => MarksLookup
}

export interface PageScoreLookup {
  /** Rejects only `limit`: every other failure answers `level: null`. `way` is how the page that asks leaves (`PageWay`): everything read for it leaves by that tunnel or is not read. */
  readonly websiteScore: (callerOrigin: string, address: string, way?: string) => Promise<WebsiteScore>
}

export interface PageMarkLookup {
  /**
   * What an `<orivon-mark of>` element or `orivon.trust.mark` shows for `subject`, an address or an identifier: asked as
   * `websiteScore` asks, through the same allowance. Rejects only `limit`; every other failure is a neutral mark.
   */
  readonly markFor: (callerOrigin: string, subject: string, way?: string) => Promise<PageMark>
}

/** The root of content a manifest can be read from, and the origin the shield would show it at. */
type Content = { readonly cid: string, readonly origin: string }

type Named = { readonly kind: 'content', readonly at: SchemeContent } | { readonly kind: 'name', readonly host: string }

/**
 * What a score is asked about: the identifier a provider files it under, what the address named, and the content a manifest can be read from (only for a content id).
 * `placed`: where the page is shown when the address is not the content's own, which a typed address that stands at content of its own (a feed) never is.
 */
interface Target { readonly id: string, readonly named: Named | undefined, readonly content: Content | undefined, readonly placed?: ShownAt }

/** The host of `address` when it names a name under a top-level domain a name resolver holds (the address table says which), typed bare or over https. */
function nameHostOf (address: string): string | undefined {
  const bare = BARE_ADDRESS.exec(address)?.[1]?.toLowerCase()
  const candidate = /^https:\/\//i.test(address) ? address : bare !== undefined && ADDRESSES.nameOrigin(bare) !== undefined ? `https://${address}` : undefined
  if (candidate === undefined) return undefined
  let host: string
  try {
    host = new URL(candidate).hostname
  } catch {
    return undefined
  }
  // The verifier host refuses a name its resolver does not accept (not in normal form), before it asks anyone.
  return ADDRESSES.nameOrigin(host) === undefined ? undefined : host
}

/** What `address` names for the page at `caller`: a name under a top-level domain a name resolver holds, or content an address of a scheme an integration serves names outright (never a path of it, and never a name its integration does not accept). */
async function namedBy (address: string, caller: string, spell: SpellAddress): Promise<Named | undefined> {
  const text = address.trim()
  if (text.length > MAX_ADDRESS_CHARS) return undefined
  const written = SCHEME_ADDRESS.exec(text)
  const scheme = written?.[1]?.toLowerCase()
  // An address of a scheme an integration serves is never read as a name, whatever it holds.
  if (written !== null && scheme !== undefined && ADDRESSES.claimedSchemes().some((claim) => claim.scheme === scheme)) {
    const at = await contentOfAddress(scheme, written[2]!, caller, spell)
    return at === undefined ? undefined : { kind: 'content', at }
  }
  const host = nameHostOf(text)
  return host === undefined ? undefined : { kind: 'name', host }
}

/** The way the reads of a lookup are made in, of a page that leaves by `way`: none is made for one whose way cannot be told. */
const readWayOf = (way: string | undefined): ReadWay | undefined => way === 'own' || isTunnelKind(way) ? way : undefined

/** How one lookup leaves: the client that asks the providers, and whether the reads that go through no route of the caller's are left out. */
interface Asking { readonly client: MixedScoreClient, readonly routed: boolean }

export function createPageScoreLookup (deps: PageScoreDeps): PageScoreLookup & PageMarkLookup {
  const now = deps.now ?? Date.now
  const limiter = createTokenBucketLimiter({ capacity: PAGE_LOOKUP_CAPACITY, refillPerSecond: PAGE_LOOKUP_REFILL_PER_SECOND, now })
  // Least recently used first: a Map keeps insertion order, and a use re-inserts.
  const clients = new Map<string, MixedScoreClient>()

  function clientFor (caller: string, way: ReadWay | undefined): MixedScoreClient {
    // What one tunnel could reach is no answer for a page of another, nor for a direct one.
    const key = `${way ?? ''} ${caller}`
    let client = clients.get(key)
    if (client === undefined) {
      client = createMixedScoreClient({ sources: deps.sources, mixOn: deps.mixOn, isDevEthName: deps.isDevEthName, fetchJson: async (url, origin) => await deps.fetchJson(url, origin, way), now, qualifyNames: false })
      if (clients.size >= MAX_CALLERS) clients.delete(clients.keys().next().value!)
    } else {
      clients.delete(key)
    }
    clients.set(key, client)
    return client
  }

  /**
   * What a score is asked about for `named`: the content a name resolves to is filed under its content id, and the origin the shield would show it at is the name's own; content an address names
   * is filed under the identifier of its record type, and has a root to read a manifest from only when that identifier is a content id. A typed address of a content id is read as a name is, now, inside this
   * lookup: one whose content is that id is the content's own address, and one that stands at content of its own (a feed, whose id names a pointer that stays the same while the content moves) is asked about
   * the content it stands at now, placed as the shield places that address, and is not the content's own address. An address that cannot be read now names nothing.
   */
  async function targetOf (named: Named, caller: string, { client, routed }: Asking): Promise<Target | undefined> {
    if (named.kind === 'content') {
      const { at } = named
      if (at.kind !== 'cid') return { id: at.identity, named, content: undefined }
      // A routed app's lookup resolves nothing in the verifier (its route is not the verifier's), and no provider on asks nothing, so the address is read by its own id there: an address that stands at content of its own is asked about by the id of its pointer.
      if (routed || (await client.verdictFor(undefined, undefined, caller)).verdict.status === 'off') return { id: at.identity, named, content: { cid: at.name, origin: at.origin } }
      const now = canonicalContentId(await deps.resolveNameContent(new URL(at.origin).hostname, caller) ?? '')
      const id = now === undefined ? undefined : scoreIdOf({ kind: 'cid', value: now })
      if (now === undefined || id === undefined) return undefined
      if (id === at.identity) return { id: at.identity, named, content: { cid: at.name, origin: at.origin } }
      return { id, named, content: { cid: now, origin: at.origin }, placed: shownAt(at.origin, id, false) }
    }
    const cid = canonicalContentId(await deps.resolveNameContent(named.host, caller) ?? '')
    const id = cid === undefined ? undefined : scoreIdOf({ kind: 'cid', value: cid })
    return cid === undefined || id === undefined ? undefined : { id, named, content: { cid, origin: `https://${named.host}` } }
  }

  /** What `address` names and is scored under, or undefined when it names nothing. A name that does not resolve names nothing. */
  async function addressTarget (address: string, caller: string, how: Asking): Promise<Target | undefined> {
    const named = await namedBy(address, caller, deps.canonicalName)
    // A routed app's lookup resolves no name in the verifier: the name's own route is not the app's.
    return named === undefined || (how.routed && named.kind === 'name') ? undefined : await targetOf(named, caller, how)
  }

  /**
   * Whether the judged level belongs to the address asked about. An evaluation that lists names counts at those
   * and at the content's own address, which needs no read. One that lists none keeps the content's manifest, which
   * a routed app's lookup may not read from a gateway.
   */
  async function counts (verdict: Extract<ProviderVerdict, { status: 'judged' }>, target: Target, routed: boolean): Promise<boolean> {
    const { named, content } = target
    const names = verdict.evaluation.names
    if (evaluationListsNames(verdict.evaluation)) {
      const at: ShownAt = target.placed ?? (named?.kind === 'name' ? { kind: 'name', name: named.host } : { kind: 'own-address' })
      return judgedLevelCountsAt(nameBinding(names, at))
    }
    // An identifier that is not a content id names no place a manifest could bind it to, and no name can borrow it: the verdict is about exactly it.
    if (content === undefined) return true
    if (routed) return false
    const home = await readHomeAtRoot(deps.manifestAt, content.origin, content.cid, verdict, HOME_WAIT_MS)
    return judgedLevelCounts(home.binding)
  }

  /** How the lookups of a page that leaves by `way` go: through its tunnel, and routed when it has one or its origin does. Undefined for a way that cannot be told, which is not guessed: nothing is asked. */
  function asking (caller: string, way: string | undefined): Asking | undefined {
    if (way === 'unknown') return undefined
    return { client: clientFor(caller, readWayOf(way)), routed: isTunnelKind(way) || deps.routedCaller?.(caller) === true }
  }

  async function answer (caller: string, address: string, way: string | undefined): Promise<WebsiteScore> {
    const first = deps.sources()[0]
    if (first === undefined) return { provider: null, level: null }
    const how = asking(caller, way)
    if (how === undefined) return { provider: first.address, level: null }
    const { client, routed } = how
    let target: Target | undefined
    try {
      target = await addressTarget(address, caller, how)
    } catch {
      target = undefined
    }
    if (target === undefined) return { provider: await client.providerName(caller) ?? first.address, level: null }
    const { verdict } = await client.verdictFor(target.id, undefined, caller)
    switch (verdict.status) {
      case 'judged': {
        const level = verdict.evaluation.trustlessity.level
        const counted = await counts(verdict, target, routed)
        return { provider: verdict.provider.name, level: counted && (level === 1 || level === 2 || level === 3 || level === 4) ? level : null }
      }
      case 'no-score':
        return { provider: verdict.provider.name, level: null }
      case 'off':
        return { provider: null, level: null }
      default:
        return { provider: verdict.address, level: null }
    }
  }

  /** The identifier a subject is filed under, and the content and name it stands for where it has them. Undefined when it names nothing. */
  async function markTarget (subject: string, caller: string, how: Asking): Promise<Target | undefined> {
    if (subject.length > MARK_LIMITS.subjectChars) return undefined
    const identifier = identifierOf(subject.trim())
    if (identifier !== undefined) {
      const id = scoreIdOf(identifier)
      if (id === undefined) return undefined
      // A `cid:` stands for the content the address that spells it names; the other identifiers name no place a manifest could be read from.
      const cid = identifier.kind === 'cid' ? canonicalContentId(identifier.value) : undefined
      const origin = cid === undefined ? undefined : originOfContentId(cid)
      return { id, named: undefined, content: cid === undefined || origin === undefined ? undefined : { cid, origin } }
    }
    // A name that does not resolve names nothing.
    return await addressTarget(subject, caller, how).catch(() => undefined)
  }

  async function markAnswer (caller: string, subject: string, way: string | undefined): Promise<PageMark> {
    if (deps.sources()[0] === undefined) return neutralMark('no-provider')
    const how = asking(caller, way)
    if (how === undefined) return neutralMark('not-judged')
    const { client, routed } = how
    const target = await markTarget(subject, caller, how)
    if (target === undefined) return neutralMark('names-nothing')
    const answered = await client.verdictFor(target.id, undefined, caller)
    const { verdict } = answered
    // The warnings and the names the card and the tooltip draw are the browser's to write; the page reads the provider's own.
    const browser = answered.asBrowserNames ?? answered
    const { mix } = browser
    switch (verdict.status) {
      case 'judged': {
        const level = verdict.evaluation.trustlessity.level
        if (!isScoreLevel(level) || !await counts(verdict, target, routed)) return neutralMark('not-counted', mix.warnings)
        const marks = deps.marksFor?.(verdict.provider.address)
        const named = browser.verdict.status === 'judged' ? browser.verdict.provider.name : verdict.provider.name
        return { why: 'judged', level, provider: verdict.provider.name, ...(named === verdict.provider.name ? {} : { shownProvider: named }), look: lookOf(named, marks?.marks, verdict.evaluation.mark, level, level), warnings: mix.warnings }
      }
      case 'off':
        return neutralMark('no-provider')
      default:
        return neutralMark('not-judged', mix.warnings)
    }
  }

  return {
    async markFor (callerOrigin, subject, way) {
      if (!limiter.tryConsume(callerOrigin)) throw fail('limit', 'this origin is asking for scores too frequently; wait and retry')
      try {
        return await readingAs(readWayOf(way), async () => await markAnswer(callerOrigin, subject, way), callerOrigin)
      } catch {
        return neutralMark('not-judged')
      }
    },
    async websiteScore (callerOrigin, address, way) {
      if (!limiter.tryConsume(callerOrigin)) throw fail('limit', 'this origin is asking for scores too frequently; wait and retry')
      try {
        return await readingAs(readWayOf(way), async () => await answer(callerOrigin, address, way), callerOrigin)
      } catch {
        return { provider: deps.sources()[0]?.address ?? null, level: null }
      }
    }
  }
}
