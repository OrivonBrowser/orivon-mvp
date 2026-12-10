// What `orivon.trust.websiteScore` answers: the Web3 Score providers the person has on, mixed, asked about the content an
// address names, for a page that holds the `trust.score` grant (docs/architecture/web3-score-provider.md, ADR-0058).
// The grant is the broker's check; this is what runs once it holds. A judged level counts only where the
// shield would count it: at a name the evaluation lists or at the content's own address
// (ADR-TBD-a-web3-score-counts-only-at-the-names-its-evaluation-lists), and, for an evaluation that lists no
// names, where the content's manifest names the host (ADR-0056). Nothing here is shared with the
// shell's own provider lookups or with another caller, see README.md's Design notes.
import { fail } from '../../broker/errors.js'
import { createTokenBucketLimiter } from '../../broker/transport/token-bucket.js'
import { canonicalCid } from '../../protocols/ipfs/names.js'
import { parseReference, referenceCid } from '../../protocols/swarm/reference.js'
import { BUILTIN_ADDRESSES } from '../../protocols/builtin.js'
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
import type { PageMark } from './page-mark.js'
import { readHomeAtRoot } from './site-home.js'

/** Explore asks about some sixty sites on one load. */
export const PAGE_LOOKUP_CAPACITY = 128
const PAGE_LOOKUP_REFILL_PER_SECOND = 2
const MAX_CALLERS = 16
const MAX_ADDRESS_CHARS = 2048
/** Longer than the shield waits: a page asks about many sites at once, and a read that is still under way is shared by the next ask. */
const HOME_WAIT_MS = 5_000
const IPFS_ADDRESS = /^ipfs:\/\/([^/?#\s]+)/i
const SWARM_ADDRESS = /^bzz:\/\/([^/?#\s]+)/i
const BARE_ADDRESS = /^([^:/?#\s]+)(?:[/?#]|$)/

export interface PageScoreDeps extends MixedScoreDeps {
  /** The content CID the name `host` names, resolved through the name resolvers the person has on as a tab's load resolves a name, in `partition`, without the record an installed site pinned; undefined or a throw when it does not resolve. */
  readonly resolveNameContent: (host: string, partition: string) => Promise<string | undefined>
  /** The manifest of the content `cid` names, read through `origin` (`Loader.manifestAt`), only for an evaluation that lists no names; the shield reads it the same way. */
  readonly manifestAt: (origin: string, cid: string) => Promise<ManifestAtRoot>
  /** Whether `caller` is an app the person routed: its lookups go through its route, and the two reads that cannot (the verifier resolving a name, the loader reading a manifest from a gateway) do not happen. */
  readonly routedCaller?: (caller: string) => boolean
  /** The marks the provider at an address publishes, as the browser holds them; without it a mark is drawn with Orivon's own look. */
  readonly marksFor?: (address: string) => MarksLookup
}

export interface PageScoreLookup {
  /** Rejects only `limit`: every other failure answers `level: null`. */
  readonly websiteScore: (callerOrigin: string, address: string) => Promise<WebsiteScore>
}

export interface PageMarkLookup {
  /**
   * What an `<orivon-mark of>` element or `orivon.trust.mark` shows for `subject`, an address or an identifier: asked as
   * `websiteScore` asks, through the same allowance. Rejects only `limit`; every other failure is a neutral mark.
   */
  readonly markFor: (callerOrigin: string, subject: string) => Promise<PageMark>
}

type Content = { readonly cid: string, readonly origin: string }

type Named = { readonly kind: 'cid', readonly scheme: 'ipfs' | 'bzz', readonly cid: string } | { readonly kind: 'name', readonly host: string }

/** The host of `address` when it names a name under a top-level domain a name resolver holds (the address table says which), typed bare or over https. */
function nameHostOf (address: string): string | undefined {
  const bare = BARE_ADDRESS.exec(address)?.[1]?.toLowerCase()
  const candidate = /^https:\/\//i.test(address) ? address : bare !== undefined && BUILTIN_ADDRESSES.nameOrigin(bare) !== undefined ? `https://${address}` : undefined
  if (candidate === undefined) return undefined
  let host: string
  try {
    host = new URL(candidate).hostname
  } catch {
    return undefined
  }
  // The verifier host refuses a name its resolver does not accept (not in normal form), before it asks anyone.
  return BUILTIN_ADDRESSES.nameOrigin(host) === undefined ? undefined : host
}

function contentNamedBy (address: string): Named | undefined {
  const text = address.trim()
  if (text.length > MAX_ADDRESS_CHARS) return undefined
  const ipfs = IPFS_ADDRESS.exec(text)
  if (ipfs !== null) {
    const cid = canonicalCid(ipfs[1]!)
    return cid === undefined ? undefined : { kind: 'cid', scheme: 'ipfs', cid }
  }
  const swarm = SWARM_ADDRESS.exec(text)
  if (swarm !== null) {
    const reference = parseReference(swarm[1]!)
    return reference === undefined ? undefined : { kind: 'cid', scheme: 'bzz', cid: referenceCid(reference) }
  }
  const host = nameHostOf(text)
  return host === undefined ? undefined : { kind: 'name', host }
}

export function createPageScoreLookup (deps: PageScoreDeps): PageScoreLookup & PageMarkLookup {
  const now = deps.now ?? Date.now
  const limiter = createTokenBucketLimiter({ capacity: PAGE_LOOKUP_CAPACITY, refillPerSecond: PAGE_LOOKUP_REFILL_PER_SECOND, now })
  // Least recently used first: a Map keeps insertion order, and a use re-inserts.
  const clients = new Map<string, MixedScoreClient>()

  function clientFor (caller: string): MixedScoreClient {
    let client = clients.get(caller)
    if (client === undefined) {
      client = createMixedScoreClient({ sources: deps.sources, mixOn: deps.mixOn, isDevEthName: deps.isDevEthName, fetchJson: deps.fetchJson, now, qualifyNames: false })
      if (clients.size >= MAX_CALLERS) clients.delete(clients.keys().next().value!)
    } else {
      clients.delete(caller)
    }
    clients.set(caller, client)
    return client
  }

  /** The content's root CID, and the origin the shield would show that content at. */
  async function contentOf (named: Named, caller: string): Promise<Content | undefined> {
    const cid = named.kind === 'cid' ? named.cid : canonicalCid(await deps.resolveNameContent(named.host, caller) ?? '')
    const origin = named.kind === 'cid' ? BUILTIN_ADDRESSES.originFor(named.scheme, named.cid) : `https://${named.host}`
    return cid === undefined || origin === undefined ? undefined : { cid, origin }
  }

  /**
   * Whether the judged level belongs to the address asked about. An evaluation that lists names counts at those
   * and at the content's own address, which needs no read. One that lists none keeps the content's manifest, which
   * a routed app's lookup may not read from a gateway.
   */
  async function counts (verdict: Extract<ProviderVerdict, { status: 'judged' }>, named: Named | undefined, content: Content | undefined, routed: boolean): Promise<boolean> {
    const names = verdict.evaluation.names
    if (evaluationListsNames(verdict.evaluation)) {
      const at: ShownAt = named?.kind === 'name' ? { kind: 'name', name: named.host } : { kind: 'own-address' }
      return judgedLevelCountsAt(nameBinding(names, at))
    }
    // An identifier that is not a content id names no place a manifest could bind it to, and no name can borrow it: the verdict is about exactly it.
    if (content === undefined) return true
    if (routed) return false
    const home = await readHomeAtRoot(deps.manifestAt, content.origin, content.cid, verdict, HOME_WAIT_MS)
    return judgedLevelCounts(home.binding)
  }

  async function answer (caller: string, address: string): Promise<WebsiteScore> {
    const first = deps.sources()[0]
    if (first === undefined) return { provider: null, level: null }
    const client = clientFor(caller)
    const named = contentNamedBy(address)
    const routed = deps.routedCaller?.(caller) === true
    let content: Content | undefined
    try {
      content = named === undefined || (routed && named.kind === 'name') ? undefined : await contentOf(named, caller)
    } catch {
      content = undefined
    }
    if (content === undefined) return { provider: await client.providerName(caller) ?? first.address, level: null }
    const { verdict } = await client.verdictFor(scoreIdOf({ kind: 'cid', value: content.cid }), undefined, caller)
    switch (verdict.status) {
      case 'judged': {
        const level = verdict.evaluation.trustlessity.level
        const counted = await counts(verdict, named, content, routed)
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
  async function markTarget (subject: string, caller: string, routed: boolean): Promise<{ id: string, named: Named | undefined, content: Content | undefined } | undefined> {
    const identifier = identifierOf(subject.trim())
    if (identifier !== undefined) {
      const id = scoreIdOf(identifier)
      if (id === undefined) return undefined
      // A `cid:` stands for the content an `ipfs://` address would; the other identifiers name no place a manifest could be read from.
      const cid = identifier.kind === 'cid' ? canonicalCid(identifier.value) : undefined
      const origin = cid === undefined ? undefined : BUILTIN_ADDRESSES.originFor('ipfs', cid)
      return { id, named: undefined, content: cid === undefined || origin === undefined ? undefined : { cid, origin } }
    }
    const named = contentNamedBy(subject)
    if (named === undefined || (routed && named.kind === 'name')) return undefined
    // A name that does not resolve names nothing.
    const content = await contentOf(named, caller).catch(() => undefined)
    const id = content === undefined ? undefined : scoreIdOf({ kind: 'cid', value: content.cid })
    return id === undefined ? undefined : { id, named, content }
  }

  async function markAnswer (caller: string, subject: string): Promise<PageMark> {
    if (deps.sources()[0] === undefined) return neutralMark('no-provider')
    const client = clientFor(caller)
    const routed = deps.routedCaller?.(caller) === true
    const target = await markTarget(subject, caller, routed)
    if (target === undefined) return neutralMark('names-nothing')
    const { verdict, mix } = await client.verdictFor(target.id, undefined, caller)
    switch (verdict.status) {
      case 'judged': {
        const level = verdict.evaluation.trustlessity.level
        if (!isScoreLevel(level) || !await counts(verdict, target.named, target.content, routed)) return neutralMark('not-counted', mix.warnings)
        const marks = deps.marksFor?.(verdict.provider.address)
        return { why: 'judged', level, provider: verdict.provider.name, look: lookOf(verdict.provider.name, marks?.marks, verdict.evaluation.mark, level, level), warnings: mix.warnings }
      }
      case 'off':
        return neutralMark('no-provider')
      default:
        return neutralMark('not-judged', mix.warnings)
    }
  }

  return {
    async markFor (callerOrigin, subject) {
      if (!limiter.tryConsume(callerOrigin)) throw fail('limit', 'this origin is asking for scores too frequently; wait and retry')
      try {
        return await markAnswer(callerOrigin, subject)
      } catch {
        return neutralMark('not-judged')
      }
    },
    async websiteScore (callerOrigin, address) {
      if (!limiter.tryConsume(callerOrigin)) throw fail('limit', 'this origin is asking for scores too frequently; wait and retry')
      try {
        return await answer(callerOrigin, address)
      } catch {
        return { provider: deps.sources()[0]?.address ?? null, level: null }
      }
    }
  }
}
