// What a page's code asks of Orivon's own IPFS node by itself, with nothing mounted (`IPFS_0_3`'s `block` and `providers`): one block of a content id,
// and who the network says provides it. The node is trusted to fetch and to count and for nothing else: a block is hashed here against its content id before
// a byte of it is handed on, a peer list is cut to what a page may be told, and a node that does not advertise `providers` in `x-orivon-node-features` is
// sent nothing and answers `unavailable`. Both read the node only: no public gateway is ever asked for a page's code.

import { CID } from 'multiformats/cid'
import { GatewayFailure, GatewayPool, TooLarge, askGateway, readCapped } from '../gateways/gateways.js'
import { LOCAL_NODE_CONCURRENCY, LOCAL_NODE_QUARANTINE_MS } from '../ipfs/gatherer.js'
import { DEFAULT_LIMITS } from '../ipfs/limits.js'
import { BlockRefused, checkCidAccepted, inlineBlock, verifyBlock } from '../ipfs/verify-block.js'
import type { RoutePace } from '../route-pace.js'
import { CODE_PARTITION, canonicalCid, codeFailure } from './code-reads.js'
import { fail, isCount, isFailure, jsonOf, prepare, statusFailure } from './ipfs-keep.js'
import type { KeepDeps } from './ipfs-keep.js'
import { MAX_BLOCK_BYTES, MAX_PEER_ID_CHARS, MAX_PROVIDERS_MS, MAX_PROVIDER_PEERS, MIN_PROVIDERS_MS, PROVIDER_LOOKUPS_IN_ALL, PROVIDER_LOOKUPS_PER_PARTITION } from './ipfs-read-protocol.js'
import type { HostReplies, HostRequest } from './protocol.js'

type IpfsBlock = Extract<HostRequest, { kind: 'ipfs-block' }>
type IpfsProvidersRequest = Extract<HostRequest, { kind: 'ipfs-providers' }>

/** The block reads and record reads in flight to the node at once, and the most one site holds of them: a third of the node's own request slots, so a site that asks for blocks nobody has leaves the node's other requests their slots. */
export const NODE_READS_IN_ALL = Math.max(2, Math.floor(LOCAL_NODE_CONCURRENCY / 3))
export const NODE_READS_PER_PARTITION = Math.max(1, Math.floor(NODE_READS_IN_ALL / 2))
/** How long the node may take to start answering a block it has to find on the network. */
const BLOCK_WAIT_MS = 30_000
/** A peer id as the node writes one: letters and digits, as base58 and base32 spell them. */
const PEER_ID = /^[A-Za-z0-9]{1,100}$/

/** What the host reads of the node besides mounting content: the pool its requests are held in, and the places for lookups of providers. */
export interface NodeReads {
  readonly keep: KeepDeps
  /** The node's endpoint as a gateway of its own, so a block read waits in a slot, a site holds only its share, and a 429 cools the node as it does for a mount. Absent when the person reads IPFS from public gateways. */
  readonly pool: GatewayPool | undefined
  readonly lookups: ProviderLookups
}

export function createNodeReads (keep: KeepDeps, route: RoutePace): NodeReads {
  const pool = keep.node === undefined
    ? undefined
    : new GatewayPool([keep.node.endpoint], NODE_READS_IN_ALL, Date.now, { lieQuarantineMs: LOCAL_NODE_QUARANTINE_MS, serverErrorsAreAnswers: true, partitionShare: NODE_READS_PER_PARTITION, route })
  return { keep, pool, lookups: new ProviderLookups() }
}

/** One lookup of providers for a site at a time, and two for the computer: the node answers a third with 429, and a site must not be the one that fills its two places. */
export class ProviderLookups {
  private readonly running = new Map<string, number>()

  /** The place for a lookup of `partition`, to be given back with `release`; or why there is none. */
  take (partition: string): { readonly release: () => void } | 'site' | 'computer' {
    const own = this.running.get(partition) ?? 0
    if (own >= PROVIDER_LOOKUPS_PER_PARTITION) return 'site'
    if ([...this.running.values()].reduce((all, count) => all + count, 0) >= PROVIDER_LOOKUPS_IN_ALL) return 'computer'
    this.running.set(partition, own + 1)
    let given = false
    return {
      release: () => {
        if (given) return
        given = true
        const left = (this.running.get(partition) ?? 1) - 1
        if (left <= 0) this.running.delete(partition)
        else this.running.set(partition, left)
      }
    }
  }
}

const refused = (reason: string): HostReplies['ipfs-block'] => fail('refused', reason)

/** What an error from reading the block means for the caller. */
function blockFailure (error: unknown, tooLarge: boolean, signal: AbortSignal): HostReplies['ipfs-block'] {
  if (error instanceof BlockRefused) {
    if (error.reason === 'mismatch') return fail('unverifiable', 'the node sent a block that is not the one the content id names')
    if (error.reason === 'too-large' || error.reason === 'too-many-links') return fail('limit', `the block is over what a read answers: ${error.message}`)
    return refused(error.message)
  }
  if (signal.aborted) return fail('unavailable', 'the read was stopped, or did not finish in the time this call was given')
  if (tooLarge) return fail('limit', `the block is over the ${String(MAX_BLOCK_BYTES)} bytes a read answers`)
  if (error instanceof GatewayFailure) {
    if (error.status === 404) return fail('not-found', 'the node does not have that block, and could not find it')
    if (error.outcome.kind === 'rate-limited') return fail('limit', 'the node is busy reading other blocks')
    return fail('unavailable', error.message)
  }
  return codeFailure(error)
}

/** The raw block `cid` names, from the node, hashed against `cid` before it is answered: in the caller's partition, or from the network alone when `network` is set, which sends the node no partition at all. */
export async function ipfsBlock (request: IpfsBlock, reads: NodeReads, cancelled?: AbortSignal): Promise<HostReplies['ipfs-block']> {
  if (!CODE_PARTITION.test(request.partition)) return refused('a read is made only in the partition of the code that asks')
  const cid = canonicalCid(request.cid)
  if (cid === undefined) return refused('the CID is not a base32 CIDv1')
  const parsed = CID.parse(cid)
  try {
    checkCidAccepted(parsed)
  } catch (error) {
    return refused((error as Error).message)
  }
  // An identity CID is its own block: nothing is asked of anyone.
  const inline = inlineBlock(parsed)
  if (inline !== undefined) return { ok: true, bytes: inline }
  const ready = await prepare(reads.keep, request.partition, request.route, [], cancelled, request.deadlineMs, request.network === true ? { anonymous: true } : {})
  if (isFailure(ready)) return ready
  const { pool } = reads
  if (pool === undefined) return fail('unavailable', 'IPFS is read from public gateways: a block of a page\'s code is read from the IPFS node Orivon runs on this computer')
  let tooLarge = false
  try {
    const bytes = await askGateway(
      pool, ready.read, ready.endpoint,
      // The slot is the site's whatever the node is sent: asking for the network alone is no way past a site's share.
      { url: `${ready.endpoint}/ipfs/${cid}?format=raw`, accept: 'application/vnd.ipld.raw', timeoutMs: Math.min(request.deadlineMs ?? BLOCK_WAIT_MS, BLOCK_WAIT_MS), maxBytes: MAX_BLOCK_BYTES, partition: request.partition },
      async (response, progress) => {
        try {
          return await readCapped(response, MAX_BLOCK_BYTES, progress)
        } catch (error) {
          tooLarge = error instanceof TooLarge
          throw error
        }
      },
      ready.signal
    )
    await verifyBlock(parsed, bytes, DEFAULT_LIMITS)
    return { ok: true, bytes }
  } catch (error) {
    return blockFailure(error, tooLarge, ready.signal)
  }
}

/** The peers a node's answer lists, as the page may be told them: ids only, none past what was asked for. */
function peersOf (list: unknown, max: number): string[] {
  if (!Array.isArray(list)) return []
  const peers: string[] = []
  for (const entry of list as unknown[]) {
    const peer = typeof entry === 'object' && entry !== null ? (entry as { peer?: unknown }).peer : undefined
    if (typeof peer === 'string' && peer.length <= MAX_PEER_ID_CHARS && PEER_ID.test(peer) && !peers.includes(peer)) peers.push(peer)
    if (peers.length >= Math.min(max, MAX_PROVIDER_PEERS)) break
  }
  return peers
}

/** Who the network says provides `cid`: the node's own lookup, asked for at most `timeoutMs` and `max` peers. The node is sent no partition, since the question is the network's and no site's. */
export async function ipfsProviders (request: IpfsProvidersRequest, reads: NodeReads, cancelled?: AbortSignal): Promise<HostReplies['ipfs-providers']> {
  if (!CODE_PARTITION.test(request.partition)) return fail('refused', 'a lookup is made only in the partition of the code that asks')
  const cid = canonicalCid(request.cid)
  if (cid === undefined) return fail('refused', 'the CID is not a base32 CIDv1')
  const { timeoutMs, max } = request
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < MIN_PROVIDERS_MS || timeoutMs > MAX_PROVIDERS_MS) return fail('refused', `the time of a lookup is between ${String(MIN_PROVIDERS_MS)} and ${String(MAX_PROVIDERS_MS)} milliseconds`)
  if (!Number.isSafeInteger(max) || max < 1 || max > MAX_PROVIDER_PEERS) return fail('refused', `a lookup asks for between 1 and ${String(MAX_PROVIDER_PEERS)} peers`)
  const place = reads.lookups.take(request.partition)
  if (place === 'site') return fail('limit', 'a lookup of providers for this site is running already')
  if (place === 'computer') return fail('limit', 'two lookups of providers are running on this computer already')
  try {
    const ready = await prepare(reads.keep, request.partition, request.route, 'providers', cancelled, request.deadlineMs, { anonymous: true })
    if (isFailure(ready)) return ready
    try {
      const response = await ready.write(`${ready.endpoint}/orivon/providers/${cid}?timeoutMs=${String(timeoutMs)}&max=${String(max)}`, { method: 'GET', headers: ready.headers, signal: ready.signal })
      if (response.status === 429) {
        await response.body?.cancel()
        return fail('limit', 'the node is running its lookups of providers already')
      }
      if (response.status === 503) {
        await response.body?.cancel()
        return fail('unavailable', 'the node cannot ask the network for providers now')
      }
      if (!response.ok) return await statusFailure(response, 'the lookup')
      const body = await jsonOf(response) as { providers?: unknown, count?: unknown, complete?: unknown } | null
      if (typeof body !== 'object' || body === null || !Array.isArray(body.providers)) return fail('unavailable', 'the node answered a lookup of providers with something unexpected')
      const peers = peersOf(body.providers, max)
      return { ok: true, providers: { count: Math.max(isCount(body.count) ? body.count : 0, peers.length), complete: body.complete === true, peers } }
    } catch (error) {
      if (ready.signal.aborted) return fail('unavailable', 'the lookup was stopped, or did not finish in the time this call was given')
      return codeFailure(error)
    }
  } finally {
    place.release()
  }
}
