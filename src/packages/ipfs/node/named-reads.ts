// What a page's code asks of the node itself and of the names that change (`IPFS_0_3`'s `nameGet`, `resolve`, `block`, `providers` and `nameRecord`), answered by the node's page: what an IPNS name points
// at now (the record proved again for each call, with the signature, the end and a sequence that never goes below one seen before), the signed record of a name, one raw block, and who provides a content id.
// The node is trusted to fetch and to count and for nothing else: a block is hashed against its content id before a byte of it is handed on, a record is checked here, a peer list is cut to what a page may be
// told, and a node that does not advertise `providers` is sent nothing. A name is a key and never a DNS name (a DNSLink would send a query of the page's choosing to a DNS server of its choosing), only the
// node is asked, and no public gateway ever is. Reads work without a space (the node keeps nothing for them).
import { CID } from 'multiformats/cid'
import { GatewayFailure, GatewayPool, TooLarge, askGateway, readCapped } from '../../../protocols/gateways/gateways.js'
import { LOCAL_NODE_CONCURRENCY, LOCAL_NODE_QUARANTINE_MS } from '../../../protocols/ipfs/gatherer.js'
import type { IpfsGatherer } from '../../../protocols/ipfs/gatherer.js'
import { IpnsLookupFailed, resolveIpnsKey } from '../../../protocols/ipfs/ipns.js'
import type { SequenceStore } from '../../../protocols/ipfs/ipns.js'
import { DEFAULT_LIMITS } from '../../../protocols/ipfs/limits.js'
import { canonicalKey } from '../../../protocols/ipfs/names.js'
import { BlockRefused, checkCidAccepted, inlineBlock, verifyBlock } from '../../../protocols/ipfs/verify-block.js'
import { pointerChainVerdict } from '../../../protocols/resolution/pointer-chain.js'
import { rootId } from '../../../protocols/resolution/records.js'
import type { MountedSite } from '../../../protocols/resolution/providers.js'
import type { NameRecord } from '../../../protocols/resolution/records.js'
import { MAX_BLOCK_BYTES, MAX_PEER_ID_CHARS, MAX_PROVIDERS_MS, MAX_PROVIDER_PEERS, MIN_PROVIDERS_MS, PROVIDER_LOOKUPS_IN_ALL, PROVIDER_LOOKUPS_PER_PARTITION } from '../../../protocols/verifier-host/ipfs-read-protocol.js'
import type { IpnsRecordAnswer } from '../../../protocols/verifier-host/ipfs-read-protocol.js'
import { MAX_CODE_READ_BYTES } from '../../../protocols/verifier-host/protocol.js'
import type { CodeReply } from '../../../protocols/verifier-host/protocol.js'
import { fail, isCount, isFailure, jsonOf, prepare, statusFailure } from './keep.js'
import type { KeepDeps } from './keep.js'
import { MountGate, SPACE, canonicalCid, codeFailure, pathRefusal, readFailure, readSignal, readSiteFile } from './read.js'

/** The longest a name's record may take to come: the node's own lookup of a name nobody reached lately, which a node that checks its 404 runs to its end before it says there is none. */
const RECORD_WAIT_MS = 30_000
/** How long the node may take to start answering a block it has to find on the network. */
const BLOCK_WAIT_MS = 30_000
/** The longest an IPNS key can be as one host label. */
const MAX_KEY_LABEL = 63
/** A peer id as the node writes one: letters and digits, as base58 and base32 spell them. */
const PEER_ID = /^[A-Za-z0-9]{1,100}$/
/** The block reads and record reads in flight to the node at once, and the most one site holds of them: a third of the node's own request slots, so a site that asks for blocks nobody has leaves the node's other requests their slots. */
const NODE_READS_IN_ALL = Math.max(2, Math.floor(LOCAL_NODE_CONCURRENCY / 3))
const NODE_READS_PER_PARTITION = Math.max(1, Math.floor(NODE_READS_IN_ALL / 2))

const refuse = (reason: string): CodeReply<never> => fail('refused', reason)

/** The key `name` as the one canonical spelling (base36, as the node and the address bar write it), or why this read takes no such name: one name is one mount, and a DNS name is no key. */
function keyRefusal (name: string): string | undefined {
  if (name.length === 0 || name.length > MAX_KEY_LABEL || name.includes('.')) return 'an IPNS name is a key in base36, not a DNS name'
  return canonicalKey(name) === name ? undefined : 'the IPNS name is not a key in its canonical base36 spelling'
}

/** The sequence as a number a page can hold, or none when it is past 2^53: the record's bytes still carry it exactly. */
const sequenceOf = (sequence: bigint): { readonly sequence?: number } => sequence <= BigInt(Number.MAX_SAFE_INTEGER) ? { sequence: Number(sequence) } : {}

/** The end of a record as a count of milliseconds a page can hold; a record whose end is no time at all is no record this read answers. */
const endOf = (validUntil: number): number | undefined => Number.isSafeInteger(validUntil) && validUntil >= 0 ? validUntil : undefined

/** One lookup of providers for a site at a time, and two for the computer: the node answers a third with 429, and a site must not be the one that fills its two places. */
export class ProviderLookups {
  private readonly running = new Map<string, number>()

  /** The place for a lookup of `space`, to be given back with `release`; or why there is none. */
  take (space: string): { readonly release: () => void } | 'site' | 'computer' {
    const own = this.running.get(space) ?? 0
    if (own >= PROVIDER_LOOKUPS_PER_PARTITION) return 'site'
    if ([...this.running.values()].reduce((all, count) => all + count, 0) >= PROVIDER_LOOKUPS_IN_ALL) return 'computer'
    this.running.set(space, own + 1)
    let given = false
    return {
      release: () => {
        if (given) return
        given = true
        const left = (this.running.get(space) ?? 1) - 1
        if (left <= 0) this.running.delete(space)
        else this.running.set(space, left)
      }
    }
  }
}

export interface NamedReadsDeps {
  /** The node's endpoint, the page's `fetch` that reaches it and what a read waits for: the same as the keeps. */
  readonly node: KeepDeps
  /** The verifying reader over the node alone, whose sequence store holds the newest record seen of each name. */
  readonly reader: Pick<IpfsGatherer, 'mount'>
  readonly sequences: SequenceStore
  readonly gate?: MountGate
  readonly lookups?: ProviderLookups
}

export interface NamedReads {
  readonly nameGet: (space: string | undefined, name: string, path: string | undefined, maxBytes: number, cancelled?: AbortSignal) => Promise<CodeReply<{ readonly bytes: Uint8Array }>>
  readonly resolve: (space: string | undefined, name: string, cancelled?: AbortSignal) => Promise<CodeReply<{ readonly cid: string, readonly sequence?: number }>>
  readonly block: (space: string | undefined, cid: string, network: boolean, cancelled?: AbortSignal, deadlineMs?: number) => Promise<CodeReply<{ readonly bytes: Uint8Array }>>
  readonly providers: (space: string | undefined, cid: string, timeoutMs: number, max: number, cancelled?: AbortSignal, deadlineMs?: number) => Promise<CodeReply<{ readonly providers: { readonly count: number, readonly complete: boolean, readonly peers: readonly string[] } }>>
  readonly nameRecord: (space: string | undefined, name: string, cancelled?: AbortSignal, deadlineMs?: number) => Promise<CodeReply<{ readonly answer: IpnsRecordAnswer }>>
}

/**
 * What the mount of `site` says of the record it followed: its sequence when the record names content. A record whose value is a DNS name or another key makes the mount follow a hop the key's holder did not
 * sign (a TXT answer anyone on the DNS path can write): such a name is neither read as what its holder signed nor answered, so every hop must be proven and the one hop of the key must be a path of content.
 */
function checkedRecord (site: MountedSite, key: string): { readonly sequence: bigint } | CodeReply<never> {
  const hops = site.pointers.filter((step) => step.step === 'ipns-record')
  const hop = hops.find((step) => step.key === key)
  if (hop?.step !== 'ipns-record' || hop.viaSource !== undefined) return fail('unverifiable', 'the record of the name was not checked by the browser')
  if (hops.length !== 1 || !hop.target.startsWith('/ipfs/') || !pointerChainVerdict(site.pointers).verified) return fail('unavailable', 'the record of the name points through another name, which this read does not follow')
  return { sequence: hop.sequence }
}

/** What an error from reading the block means for the caller. */
function blockFailure (error: unknown, tooLarge: boolean, signal: AbortSignal): CodeReply<never> {
  if (error instanceof BlockRefused) {
    if (error.reason === 'mismatch') return fail('unverifiable', 'the node sent a block that is not the one the content id names')
    if (error.reason === 'too-large' || error.reason === 'too-many-links') return fail('limit', `the block is over what a read answers: ${error.message}`)
    return refuse(error.message)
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

export function createNamedReads (deps: NamedReadsDeps): NamedReads {
  const gate = deps.gate ?? new MountGate()
  const lookups = deps.lookups ?? new ProviderLookups()
  /** The node as a gateway of its own, so a block read waits in a slot, a site holds only its share, and a 429 cools the node as it does for a mount. */
  const pool = new GatewayPool([deps.node.endpoint], NODE_READS_IN_ALL, Date.now, { lieQuarantineMs: LOCAL_NODE_QUARANTINE_MS, serverErrorsAreAnswers: true, partitionShare: NODE_READS_PER_PARTITION })
  const spaceRefusal = (space: string | undefined): string | undefined => space !== undefined && !SPACE.test(space) ? 'a read is made only in the space of the site that asks' : undefined

  /** The name's mount in `space`, proved now and not taken from a mount kept before: a name that was updated is read as it is, not as it was a moment ago. */
  async function proven (space: string | undefined, name: string, signal: AbortSignal): Promise<{ readonly site: MountedSite, readonly sequence: bigint } | CodeReply<never>> {
    const record: NameRecord = { type: 'contenthash', pointer: { kind: 'ipns-key', key: name }, provenance: { via: 'address' } }
    const site = await gate.run(space ?? '', async () => await deps.reader.mount(name, [record], signal, space), signal)
    const checked = checkedRecord(site, name)
    return 'ok' in checked ? checked : { site, sequence: checked.sequence }
  }

  return {
    async nameGet (space, name, path, maxBytes, cancelled) {
      const refusal = spaceRefusal(space) ?? keyRefusal(name) ?? pathRefusal(path) ?? (!Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > MAX_CODE_READ_BYTES ? `the limit must be between 1 and ${String(MAX_CODE_READ_BYTES)} bytes` : undefined)
      if (refusal !== undefined) return refuse(refusal)
      const signal = readSignal(cancelled)
      try {
        const found = await proven(space, name, signal)
        if ('ok' in found) return found
        const read = await readSiteFile(found.site, path, maxBytes, signal)
        return read.ok ? { ok: true, bytes: read.bytes } : read
      } catch (error) {
        return readFailure(error, signal)
      }
    },

    async resolve (space, name, cancelled) {
      const refusal = spaceRefusal(space) ?? keyRefusal(name)
      if (refusal !== undefined) return refuse(refusal)
      const signal = readSignal(cancelled)
      try {
        const found = await proven(space, name, signal)
        if ('ok' in found) return found
        const { root } = found.site
        if (root === undefined || 'identity' in root || root.kind !== 'ipfs') return fail('unverifiable', 'the name does not point at IPFS content')
        return { ok: true, cid: rootId(root), ...(found.sequence <= BigInt(Number.MAX_SAFE_INTEGER) && { sequence: Number(found.sequence) }) }
      } catch (error) {
        return readFailure(error, signal)
      }
    },

    /** The raw block `cid` names, from the node, hashed against `cid` before it is answered: in the caller's space, or from the network alone when `network` is set, which sends the node no space at all. */
    async block (space, text, network, cancelled, deadlineMs) {
      const refusal = spaceRefusal(space)
      if (refusal !== undefined) return refuse(refusal)
      const cid = canonicalCid(text)
      if (cid === undefined) return refuse('the CID is not a base32 CIDv1')
      const parsed = CID.parse(cid)
      try {
        checkCidAccepted(parsed)
      } catch (error) {
        return refuse((error as Error).message)
      }
      // An identity CID is its own block: nothing is asked of anyone.
      const inline = inlineBlock(parsed)
      if (inline !== undefined) return { ok: true, bytes: inline }
      const ready = await prepare(deps.node, space, [], cancelled, deadlineMs, network || space === undefined ? { anonymous: true } : {})
      if (isFailure(ready)) return ready
      let tooLarge = false
      try {
        const bytes = await askGateway(
          pool, async (url, init) => await deps.node.send(url, { ...init, headers: { ...init.headers, ...ready.headers } }), ready.endpoint,
          // The slot is the site's whatever the node is sent: asking for the network alone is no way past a site's share.
          { url: `${ready.endpoint}/ipfs/${cid}?format=raw`, accept: 'application/vnd.ipld.raw', timeoutMs: Math.min(deadlineMs ?? BLOCK_WAIT_MS, BLOCK_WAIT_MS), maxBytes: MAX_BLOCK_BYTES, partition: space ?? '' },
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
    },

    /** Who the network says provides `cid`: the node's own lookup, asked for at most `timeoutMs` and `max` peers. The node is sent no space, since the question is the network's and no site's. */
    async providers (space, text, timeoutMs, max, cancelled, deadlineMs) {
      const refusal = spaceRefusal(space)
      if (refusal !== undefined) return refuse(refusal)
      const cid = canonicalCid(text)
      if (cid === undefined) return refuse('the CID is not a base32 CIDv1')
      if (!Number.isSafeInteger(timeoutMs) || timeoutMs < MIN_PROVIDERS_MS || timeoutMs > MAX_PROVIDERS_MS) return refuse(`the time of a lookup is between ${String(MIN_PROVIDERS_MS)} and ${String(MAX_PROVIDERS_MS)} milliseconds`)
      if (!Number.isSafeInteger(max) || max < 1 || max > MAX_PROVIDER_PEERS) return refuse(`a lookup asks for between 1 and ${String(MAX_PROVIDER_PEERS)} peers`)
      const place = lookups.take(space ?? '')
      if (place === 'site') return fail('limit', 'a lookup of providers for this site is running already')
      if (place === 'computer') return fail('limit', 'two lookups of providers are running on this computer already')
      try {
        const ready = await prepare(deps.node, space, 'providers', cancelled, deadlineMs, { anonymous: true })
        if (isFailure(ready)) return ready
        try {
          const response = await deps.node.send(`${ready.endpoint}/orivon/providers/${cid}?timeoutMs=${String(timeoutMs)}&max=${String(max)}`, { method: 'GET', headers: ready.headers, signal: ready.signal })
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
    },

    /** The signed record of `name` as its key signed it, and what it says whatever its value is: no content is read and no further name followed. A record that has ended is `ended`, and `none` is said only by a node that advertises it checks its 404 and answered one. */
    async nameRecord (space, name, cancelled, deadlineMs) {
      const refusal = spaceRefusal(space) ?? keyRefusal(name)
      if (refusal !== undefined) return refuse(refusal)
      const ready = await prepare(deps.node, space, [], cancelled, deadlineMs, space === undefined ? { anonymous: true } : {})
      if (isFailure(ready)) return ready
      const { signal } = ready
      const read = async (url: string, init: RequestInit): Promise<Response> => await deps.node.send(url, { ...init, headers: { ...init.headers, ...ready.headers } })
      try {
        // Only the node is asked: a name service would learn which name a page looked for, and is not the node's own network.
        const record = await resolveIpnsKey(name, read, { pool, nameServices: [] }, deps.sequences, { blockTimeoutMs: RECORD_WAIT_MS, recordTimeoutMs: RECORD_WAIT_MS, hedgeDelayMs: DEFAULT_LIMITS.hedgeDelayMs }, signal, () => {})
        const validUntil = endOf(record.validUntil)
        if (validUntil === undefined) return fail('unverifiable', 'the record names no end the browser can read')
        return { ok: true, answer: { state: 'found', record: record.bytes, value: record.value, ...sequenceOf(record.sequence), validUntil } }
      } catch (error) {
        if (!(error instanceof IpnsLookupFailed) || signal.aborted) return readFailure(error, signal)
        const { ended } = error
        if (ended !== undefined) {
          // A record that ended, from a node that never offered one past it, is the newest this browser can know: one older than a sequence seen before is a rollback.
          const floor = deps.sequences.highest(name)
          const endedAt = endOf(ended.validUntil)
          if (floor !== undefined && ended.sequence < floor) return fail('unverifiable', `the node offered a record older than one seen before (sequence ${String(ended.sequence)}, after ${String(floor)})`)
          if (endedAt === undefined) return fail('unverifiable', 'the record names no end the browser can read')
          return { ok: true, answer: { state: 'ended', ...sequenceOf(ended.sequence), validUntil: endedAt } }
        }
        if (error.notFoundBy.includes(ready.endpoint) && ready.advertised.includes('ipns-not-found-checked')) return { ok: true, answer: { state: 'none' } }
        return codeFailure(error)
      }
    }
  }
}
