// What `orivon.trust.websiteScore` answers: the Web3 Score provider the person chose, asked about the content an
// address names, for a page that holds the `trust.score` grant (docs/architecture/web3-score-provider.md, ADR-0058).
// The grant is the broker's check; this is what runs once it holds. A judged level counts only where the content's
// manifest names the host asked about, as on the shield (ADR-0056). Nothing here is shared with the shell's own
// provider lookups or with another caller, see README.md's Design notes.
import { fail } from '../../broker/errors.js'
import { createTokenBucketLimiter } from '../../broker/transport/token-bucket.js'
import { canonicalCid } from '../../protocols/ipfs/names.js'
import { parseReference, referenceCid } from '../../protocols/swarm/reference.js'
import { BUILTIN_ADDRESSES } from '../../protocols/builtin.js'
import { scoreIdOf } from '../../trust/score-provider.js'
import { judgedLevelCounts } from '../../trust/domain-binding.js'
import type { ManifestAtRoot } from '../../loader/fetch/manifest-at-root.js'
import type { WebsiteScore } from '../../contracts/index.js'
import { createScoreProviderClient } from './score-provider-client.js'
import type { ScoreProviderClient, ScoreProviderDeps } from './score-provider-client.js'
import { readHomeAtRoot } from './site-home.js'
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
const IPFS_ADDRESS = /^ipfs:\/\/([^/?#\s]+)/i
const SWARM_ADDRESS = /^bzz:\/\/([^/?#\s]+)/i
const BARE_ADDRESS = /^([^:/?#\s]+)(?:[/?#]|$)/

export interface PageScoreDeps extends ScoreProviderDeps {
  /** `way`: how the page that asks leaves, by its tunnel or directly, whatever tab shows its address besides; undefined when no page asks. */
  readonly fetchJson: (url: string, origin?: string, way?: ReadWay) => ReturnType<ScoreProviderDeps['fetchJson']>
  /** The content CID a `.eth` host names, resolved by the verifier in `partition`; undefined or a throw when it does not resolve. */
  readonly resolveEthContent: (host: string, partition: string) => Promise<string | undefined>
  /** The manifest of the content `cid` names, read through `origin` (`Loader.manifestAt`); the shield reads it the same way. */
  readonly manifestAt: (origin: string, cid: string) => Promise<ManifestAtRoot>
  /** Whether `caller` is an app or website the person routed (a page in a tunnel's profile is routed whatever this says): its lookups go through its route, and the two reads that cannot (the verifier resolving a name, the loader reading a manifest from a gateway) do not happen. */
  readonly routedCaller?: (caller: string) => boolean
}

export interface PageScoreLookup {
  /** Rejects only `limit`: every other failure answers `level: null`. `way` is how the page that asks leaves (`PageWay`): everything read for it leaves by that tunnel or is not read. */
  readonly websiteScore: (callerOrigin: string, address: string, way?: string) => Promise<WebsiteScore>
}

type Named = { readonly kind: 'cid', readonly scheme: 'ipfs' | 'bzz', readonly cid: string } | { readonly kind: 'eth', readonly host: string }

/** The host of `address` when it names a name under a top-level domain a built-in protocol resolves (`.eth`, `.og`), typed bare or over https. */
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
  return host === undefined ? undefined : { kind: 'eth', host }
}

/** The way the reads of a lookup are made in, of a page that leaves by `way`: none is made for one whose way cannot be told. */
const readWayOf = (way: string | undefined): ReadWay | undefined => way === 'own' || isTunnelKind(way) ? way : undefined

export function createPageScoreLookup (deps: PageScoreDeps): PageScoreLookup {
  const now = deps.now ?? Date.now
  const limiter = createTokenBucketLimiter({ capacity: PAGE_LOOKUP_CAPACITY, refillPerSecond: PAGE_LOOKUP_REFILL_PER_SECOND, now })
  // Least recently used first: a Map keeps insertion order, and a use re-inserts.
  const clients = new Map<string, ScoreProviderClient>()

  function clientFor (caller: string, way: ReadWay | undefined): ScoreProviderClient {
    // What one tunnel could reach is no answer for a page of another, nor for a direct one.
    const key = `${way ?? ''} ${caller}`
    let client = clients.get(key)
    if (client === undefined) {
      client = createScoreProviderClient({ providerAddress: deps.providerAddress, isDevEthName: deps.isDevEthName, fetchJson: async (url, origin) => await deps.fetchJson(url, origin, way), now })
      if (clients.size >= MAX_CALLERS) clients.delete(clients.keys().next().value!)
    } else {
      clients.delete(key)
    }
    clients.set(key, client)
    return client
  }

  /** The content's root CID, and the origin the shield would show that content at. */
  async function contentOf (named: Named, caller: string): Promise<{ cid: string, origin: string } | undefined> {
    const cid = named.kind === 'cid' ? named.cid : canonicalCid(await deps.resolveEthContent(named.host, caller) ?? '')
    const origin = named.kind === 'cid' ? BUILTIN_ADDRESSES.originFor(named.scheme, named.cid) : `https://${named.host}`
    return cid === undefined || origin === undefined ? undefined : { cid, origin }
  }

  async function answer (caller: string, address: string, way: string | undefined): Promise<WebsiteScore> {
    const configured = deps.providerAddress().trim()
    if (configured === '') return { provider: null, level: null }
    // A way that cannot be told is not guessed: nothing is asked.
    if (way === 'unknown') return { provider: configured, level: null }
    const client = clientFor(caller, readWayOf(way))
    const named = contentNamedBy(address)
    const routed = isTunnelKind(way) || deps.routedCaller?.(caller) === true
    let content: { cid: string, origin: string } | undefined
    try {
      content = named === undefined || (routed && named.kind === 'eth') ? undefined : await contentOf(named, caller)
    } catch {
      content = undefined
    }
    if (content === undefined) return { provider: await client.providerName(caller) ?? configured, level: null }
    const verdict = await client.verdictFor(scoreIdOf({ kind: 'cid', value: content.cid }), undefined, caller)
    switch (verdict.status) {
      case 'judged': {
        const level = verdict.evaluation.trustlessity.level
        // The manifest that binds a level to its host is read from a gateway, which a routed app's lookup may not do.
        if (routed) return { provider: verdict.provider.name, level: null }
        const home = await readHomeAtRoot(deps.manifestAt, content.origin, content.cid, verdict, HOME_WAIT_MS)
        // A judgement of content counts only at the host its manifest names; elsewhere the page is told what the shield shows: no judged level.
        const counted = judgedLevelCounts(home.binding)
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

  return {
    async websiteScore (callerOrigin, address, way) {
      if (!limiter.tryConsume(callerOrigin)) throw fail('limit', 'this origin is asking for scores too frequently; wait and retry')
      try {
        return await readingAs(readWayOf(way), async () => await answer(callerOrigin, address, way), callerOrigin)
      } catch {
        return { provider: deps.providerAddress().trim() || null, level: null }
      }
    }
  }
}
