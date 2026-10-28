// What `orivon.trust.websiteScore` answers: the Web3 Score provider the person chose, asked about the content an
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
import { judgedLevelCounts } from '../../trust/domain-binding.js'
import { judgedLevelCountsAt, nameBinding } from '../../trust/name-binding.js'
import type { ShownAt } from '../../trust/name-binding.js'
import type { ManifestAtRoot } from '../../loader/fetch/manifest-at-root.js'
import type { WebsiteScore } from '../../contracts/index.js'
import { createScoreProviderClient } from './score-provider-client.js'
import type { ScoreProviderClient, ScoreProviderDeps } from './score-provider-client.js'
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
const BARE_ETH_ADDRESS = /^[^:/?#\s]+\.eth(?:[/?#]|$)/i

export interface PageScoreDeps extends ScoreProviderDeps {
  /** The content CID a `.eth` host names, resolved by the verifier in `partition`; undefined or a throw when it does not resolve. */
  readonly resolveEthContent: (host: string, partition: string) => Promise<string | undefined>
  /** The manifest of the content `cid` names, read through `origin` (`Loader.manifestAt`), only for an evaluation that lists no names; the shield reads it the same way. */
  readonly manifestAt: (origin: string, cid: string) => Promise<ManifestAtRoot>
  /** Whether `caller` is an app the person routed: its lookups go through its route, and the two reads that cannot (the verifier resolving a name, the loader reading a manifest from a gateway) do not happen. */
  readonly routedCaller?: (caller: string) => boolean
}

export interface PageScoreLookup {
  /** Rejects only `limit`: every other failure answers `level: null`. */
  readonly websiteScore: (callerOrigin: string, address: string) => Promise<WebsiteScore>
}

type Named = { readonly kind: 'cid', readonly scheme: 'ipfs' | 'bzz', readonly cid: string } | { readonly kind: 'eth', readonly host: string }

function ethHostOf (address: string): string | undefined {
  const candidate = /^https:\/\//i.test(address) ? address : BARE_ETH_ADDRESS.test(address) ? `https://${address}` : undefined
  if (candidate === undefined) return undefined
  let host: string
  try {
    host = new URL(candidate).hostname
  } catch {
    return undefined
  }
  // The verifier host refuses a name that is not in ENS normal form, before it asks anyone.
  return host.endsWith('.eth') && host.length > '.eth'.length ? host : undefined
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
  const host = ethHostOf(text)
  return host === undefined ? undefined : { kind: 'eth', host }
}

export function createPageScoreLookup (deps: PageScoreDeps): PageScoreLookup {
  const now = deps.now ?? Date.now
  const limiter = createTokenBucketLimiter({ capacity: PAGE_LOOKUP_CAPACITY, refillPerSecond: PAGE_LOOKUP_REFILL_PER_SECOND, now })
  // Least recently used first: a Map keeps insertion order, and a use re-inserts.
  const clients = new Map<string, ScoreProviderClient>()

  function clientFor (caller: string): ScoreProviderClient {
    let client = clients.get(caller)
    if (client === undefined) {
      client = createScoreProviderClient({ providerAddress: deps.providerAddress, isDevEthName: deps.isDevEthName, fetchJson: deps.fetchJson, now })
      if (clients.size >= MAX_CALLERS) clients.delete(clients.keys().next().value!)
    } else {
      clients.delete(caller)
    }
    clients.set(caller, client)
    return client
  }

  /** The content's root CID, and the origin the shield would show that content at. */
  async function contentOf (named: Named, caller: string): Promise<{ cid: string, origin: string } | undefined> {
    const cid = named.kind === 'cid' ? named.cid : canonicalCid(await deps.resolveEthContent(named.host, caller) ?? '')
    const origin = named.kind === 'cid' ? BUILTIN_ADDRESSES.originFor(named.scheme, named.cid) : `https://${named.host}`
    return cid === undefined || origin === undefined ? undefined : { cid, origin }
  }

  /**
   * Whether the judged level belongs to the address asked about. An evaluation that lists names counts at those
   * and at the content's own address, which needs no read. One that lists none keeps the content's manifest, which
   * a routed app's lookup may not read from a gateway.
   */
  async function counts (verdict: Extract<ProviderVerdict, { status: 'judged' }>, named: Named | undefined, content: { cid: string, origin: string }, routed: boolean): Promise<boolean> {
    const names = verdict.evaluation.names
    if (evaluationListsNames(verdict.evaluation)) {
      const at: ShownAt = named?.kind === 'eth' ? { kind: 'name', name: named.host } : { kind: 'own-address' }
      return judgedLevelCountsAt(nameBinding(names, at))
    }
    if (routed) return false
    const home = await readHomeAtRoot(deps.manifestAt, content.origin, content.cid, verdict, HOME_WAIT_MS)
    return judgedLevelCounts(home.binding)
  }

  async function answer (caller: string, address: string): Promise<WebsiteScore> {
    const configured = deps.providerAddress().trim()
    if (configured === '') return { provider: null, level: null }
    const client = clientFor(caller)
    const named = contentNamedBy(address)
    const routed = deps.routedCaller?.(caller) === true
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

  return {
    async websiteScore (callerOrigin, address) {
      if (!limiter.tryConsume(callerOrigin)) throw fail('limit', 'this origin is asking for scores too frequently; wait and retry')
      try {
        return await answer(callerOrigin, address)
      } catch {
        return { provider: deps.providerAddress().trim() || null, level: null }
      }
    }
  }
}
