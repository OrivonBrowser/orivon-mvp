// The Swarm DataGatherer: from a name's records to a mounted site whose every
// served byte was verified, with the DDOC report of its mount.

import { CID } from 'multiformats/cid'
import { ResolutionError } from '../../../protocols/resolution/records.js'
import type { NameRecord, PointerStep } from '../../../protocols/resolution/records.js'
import type { DataGatherer, DdocReport, GatherRange, GatheredFile, MountHints, MountedSite, Refusal } from '../../../protocols/resolution/providers.js'
import { PieceTally } from '../../../protocols/resolution/piece-tally.js'
import type { StepReport } from '../../../protocols/resolution/progress.js'
import { pathSegments } from '../../../protocols/resolution/path-segments.js'
import { firstStep } from '../../../protocols/resolution/pointer-chain.js'
import { BlockCache, NO_BLOCK_MEMORY } from '../../../protocols/gateways/cache.js'
import type { BlockMemory } from '../../../protocols/gateways/cache.js'
import { GatewayPool } from '../../../protocols/gateways/gateways.js'
import type { Fetch } from '../../../protocols/gateways/gateways.js'
import { ChunkSource } from './chunk-fetch.js'
import type { ChunkDeps } from './chunk-fetch.js'
import { CHECK_HERE, CheckTally, tallied } from './chunk-check.js'
import type { ChunkChecker } from './chunk-check.js'
import { feedOf, resolveFeed } from './feed.js'
import type { FeedId, FeedIndexStore, KeptFeedUpdates, ResolvedFeed, SwarmFeedStep } from './feed.js'
import { KeptFeeds } from './kept-feeds.js'
import { openFile, readWhole } from './joiner.js'
import { decodeNode, lookup } from './mantaray.js'
import type { ManifestNode } from './mantaray.js'
import { DEFAULT_LIMITS } from './limits.js'
import type { SwarmLimits } from './limits.js'
import { startNode } from './node-wait.js'
import type { Held, NodeStart, StartNode } from './node-wait.js'
import { swarmCidOf, referenceCid, referenceOfCid } from './reference.js'
import type { RoutePace } from '../../../protocols/route-pace.js'

export interface SwarmGathererOptions {
  readonly fetch: Fetch
  /** Bee-API origins asked for `/chunks`, in order of preference; none means Swarm content cannot be opened. A local node is the intended one. */
  readonly endpoints: readonly string[]
  readonly feedIndexes: FeedIndexStore
  /**
   * The newest index seen of each feed in one partition, for a mount that has one: a feed is then never read as older than that partition followed it, and what the partition followed goes with it when its
   * data is cleared. Unset, every mount's indexes are `feedIndexes`.
   */
  readonly feedIndexesFor?: (partition: string) => FeedIndexStore
  /**
   * Where the update a mount followed a feed to is kept between runs, for a mount that has a partition. A feed followed before is
   * then followed again at once, from that update checked afresh, while a look for a newer one runs in the background and
   * is used from the next mount. Unset, every mount of a feed asks the network.
   */
  readonly keptUpdates?: KeptFeedUpdates
  /**
   * Asks for the node the endpoints name, which may need starting, when a mount begins. The mount does not wait for it: a read
   * waits only where a chunk has to come from an endpoint, before any request is sent, and a rejection fails that read as it is.
   */
  readonly beforeMount?: StartNode
  /** Every mount waits for `beforeMount` before it reads anything, chunks it holds included: the node's answer is what says Swarm is switched off. */
  readonly holdMounts?: boolean
  readonly limits?: Partial<SwarmLimits>
  /** The route these requests travel, which stretches every wait the limits were written for. Direct when unset. */
  readonly route?: RoutePace
  /** A line for the report log: how long a mount and a large file took, how many chunks came from disk, and a bulk read that fell back. No line names a site or an address. */
  readonly log?: (line: string) => void
  /** Where verified chunks are kept between mounts. The host gives one that also keeps them on disk; unset, they are kept in memory for the life of this gatherer. */
  readonly memory?: BlockMemory
  /** Where a chunk read from the node is checked against its address (the store behind `memory` has its own). Unset, in the thread that reads it. */
  readonly checker?: ChunkChecker
  /** How a load that is watched names this source in the lines it reports, in the words a person reads. Unset: the node by its row's name. */
  readonly sourceName?: string
  /** The clock the pace of those lines follows. Default: the system's. */
  readonly now?: () => number
}

/** What Swarm's pieces are called in a progress line. */
const CHUNKS = { one: 'chunk', many: 'chunks' } as const

const DEFAULT_INDEX_DOCUMENT = 'index.html'
/** A media type, optionally with a charset: nothing a header could be split on. */
const CONTENT_TYPE = /^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*(?:; ?charset=[a-z0-9_-]+)?$/i
const HAS_EXTENSION = /\.[^./]+$/
/** Manifest nodes kept for the life of one mount. */
const NODES_KEPT = 64
/** A file at least this large has its read time logged. */
const LOGGED_FILE_BYTES = 256 * 1024

/** What one mount or one file read counts for its log line. */
interface Tally extends Held {
  chunks: number
  readonly checks: CheckTally
}

function newTally (): Tally {
  return { chunks: 0, checks: new CheckTally() }
}

/** ", N from a kept update" for a log line, and nothing when every feed was asked of the network. */
function keptNote (feeds: number): string {
  return feeds > 0 ? `, ${String(feeds)} from a kept update` : ''
}

/** ", N chunks from disk" for a log line, and nothing when none came from disk. */
function diskNote (chunks: number): string {
  return chunks > 0 ? `, ${String(chunks)} chunks from disk` : ''
}

/** How long a mount or a file read was held for the node, or that it was not. */
function nodeNote (tally: Held): string {
  return tally.waitedMs === undefined ? 'did not wait for the node' : `waited ${String(tally.waitedMs)} ms for the node`
}

/**
 * `memory` adding to `tally` each chunk its `recallKept` takes from disk. A lookup answers later and others run beside it,
 * so what counts is that it found a chunk, not a count taken before and after: each mount and each file read keeps a
 * tally of its own, whatever else is being read.
 */
function counted (memory: BlockMemory, tally: Tally): BlockMemory {
  const lookUp = memory.recallKept
  if (lookUp === undefined) return memory
  return {
    remember: (partition, key, block) => { memory.remember(partition, key, block) },
    recall: (partition, key) => memory.recall(partition, key),
    recallKept: async (partition, key, ran) => {
      const found = await lookUp.call(memory, partition, key, (on) => {
        tally.checks.note(on)
        ran?.(on)
      })
      if (found !== undefined) tally.chunks++
      return found
    },
    share: (partition, key, start) => memory.share(partition, key, start)
  }
}

function swarmRecord (records: readonly NameRecord[]): NameRecord | undefined {
  return records.find((r) => swarmCidOf(r.pointer) !== undefined)
}

function rootOf (record: NameRecord): string {
  const cid = swarmCidOf(record.pointer) ?? ''
  let reference: string | undefined
  try {
    reference = referenceOfCid(CID.parse(cid))
  } catch {
    reference = undefined
  }
  if (reference === undefined) throw new ResolutionError('unsupported', 'a Swarm contenthash that is not a keccak-256 reference')
  return reference
}

/** What a Swarm mount is rooted at: the root chunk's address as a CIDv1 of codec swarm-manifest over keccak-256, the CID form of its reference. The package that reads the mount tells the host the identity `cid:<cid>`; no root of this shape crosses to the host. */
export interface SwarmRoot {
  readonly kind: 'swarm'
  readonly cid: string
}

/** What this gatherer mounts: a site rooted at the CID of the reference it was read from, with, besides the chain the host reports (`pointers`), the signed update of each feed it followed on the way, which only the Swarm package reads. */
export type SwarmSite = Omit<MountedSite, 'root'> & { readonly root: SwarmRoot, readonly feeds: readonly SwarmFeedStep[] }

/** The slots of an endpoint one partition may hold while none of its reads is answered: two in three, so reads that get no answer in one leave the rest of the sites a third. */
const shareOf = (slots: number): number => Math.max(1, slots - Math.ceil(slots / 3))

/** What `createSwarmGatherer` makes: a gatherer whose mounts are rooted at the reference they read and report the feeds they followed. */
/** `floors` names the partition whose feed floors a mount with no partition follows by: it keeps no chunk and no update there. */
export type SwarmGatherer = Omit<DataGatherer, 'mount'> & { readonly mount: (...args: [...Parameters<DataGatherer['mount']>, floors?: string]) => Promise<SwarmSite> }

export function createSwarmGatherer (options: SwarmGathererOptions): SwarmGatherer {
  const limits: SwarmLimits = { ...DEFAULT_LIMITS, ...options.limits }
  /** No pool without an endpoint: the host starts with none configured, and each mount then says why nothing loads. */
  const deps: ChunkDeps | undefined = options.endpoints.length === 0
    ? undefined
    : { fetch: options.fetch, pool: new GatewayPool(options.endpoints, limits.perEndpointConcurrency, Date.now, { partitionShare: shareOf(limits.perEndpointConcurrency), ...(options.route !== undefined && { route: options.route }) }), limits, ...(options.log !== undefined && { log: options.log }) }
  const memory: BlockMemory = options.memory ?? new BlockCache()
  /** The indexes a mount in `partition` follows feeds by. */
  const indexesOf = (partition: string | undefined): FeedIndexStore => partition === undefined || options.feedIndexesFor === undefined ? options.feedIndexes : options.feedIndexesFor(partition)
  const keeping = deps === undefined || options.keptUpdates === undefined ? undefined : new KeptFeeds(deps, indexesOf, options.keptUpdates, () => options.route?.firstWait(limits.feedCheckTimeoutMs) ?? limits.feedCheckTimeoutMs, options.log)

  return {
    id: 'swarm',
    supports: (records) => swarmRecord(records) !== undefined,
    async mount (name, records, signal = new AbortController().signal, partition?: string, hints?: MountHints, floors?: string): Promise<SwarmSite> {
      const record = swarmRecord(records)
      if (record === undefined) throw new ResolutionError('unsupported', `no record of ${name} names Swarm content`)
      if (deps === undefined) throw Object.assign(new ResolutionError('unavailable', 'this build has no Swarm node to load from yet, so Swarm content cannot be opened'), { lasting: true })
      const startedAt = Date.now()
      // Cleared when the mount is done: the mount's step ends with it, and the site that outlives it holds nothing of the load's progress.
      let report = hints?.report
      const sourceNamed = options.sourceName ?? 'your Swarm node'
      const pieces = report === undefined ? undefined : new PieceTally(report, CHUNKS, () => sourceNamed, options.now)
      const node = startNode(options.beforeMount, signal)
      const fromDisk = newTally()
      /** Says once to the report `to` gives that the node is still starting, when it is: a read that finds it ready says nothing. */
      const waitingSaid = (to: () => StepReport | undefined): ((on: NodeStart) => void) => {
        let said = false
        return (on) => {
          const say = to()
          if (say === undefined || said || !on.waiting()) return
          said = true
          say(`Waiting for ${sourceNamed} to start`)
        }
      }
      const sayWaiting = waitingSaid(() => report)
      if (options.holdMounts === true) {
        sayWaiting(node)
        await node.ready(signal, fromDisk)
      }
      /** The requests of this mount, held to its partition's share of the slots. */
      const space = partition ?? floors
      const of: ChunkDeps = space === undefined ? deps : { ...deps, partition: space }
      const sourceOf = (tally: Tally, waitingOn: NodeStart, counting: PieceTally | undefined, say: (on: NodeStart) => void): ChunkSource => {
        const ready = async (reader: AbortSignal): Promise<void> => {
          say(waitingOn)
          await waitingOn.ready(reader, tally)
        }
        const checking: ChunkDeps = { ...of, checker: tallied(options.checker ?? CHECK_HERE, tally.checks) }
        return partition === undefined ? new ChunkSource(checking, NO_BLOCK_MEMORY, '', ready, counting) : new ChunkSource(checking, counted(memory, tally), partition, ready, counting)
      }
      const source = sourceOf(fromDisk, node, pieces, sayWaiting)
      const refusals: Refusal[] = []
      const onRefusal = (refusal: Refusal): void => { refusals.push(refusal) }
      const nodes = new Map<string, ManifestNode>()

      /** Nodes are read under whichever request asked, and kept only once whole. */
      const loaderFor = (forSignal: AbortSignal, from: ChunkSource) => async (reference: string): Promise<ManifestNode> => {
        const kept = nodes.get(reference)
        if (kept !== undefined) return kept
        const file = await openFile(async (address) => await from.get(address, forSignal, onRefusal), reference, { maxBytes: limits.maxManifestNodeBytes, maxTreeDepth: limits.maxTreeDepth }, (parent, leaves) => from.leaves(parent, leaves, forSignal, onRefusal))
        const node = decodeNode(await readWhole(file, limits.maxManifestNodeBytes))
        if (nodes.size < NODES_KEPT) nodes.set(reference, node)
        return node
      }

      let newerKept = false
      let fromKept = 0
      /** Follows `feed` to its newest update: the one kept for this partition when it still checks out, otherwise the network's, which is then kept. */
      const followFeed = async (feed: FeedId): Promise<ResolvedFeed> => {
        if (keeping !== undefined && partition !== undefined) {
          const kept = await keeping.follow(feed, partition)
          if (kept !== undefined) {
            fromKept++
            void keeping.newest(feed, partition, kept.index, async (reader) => { await node.again().ready(reader) }).then((found) => { if (found !== undefined && found > kept.index) newerKept = true })
            return kept
          }
        }
        // Nothing usable is kept, so the answer is the network's, and the node has to be there to give it.
        report?.(`Asking ${sourceNamed} for the newest update of a feed`)
        sayWaiting(node)
        await node.ready(signal, fromDisk)
        const resolved = await resolveFeed(feed, of, indexesOf(space), signal, onRefusal)
        if (keeping !== undefined && partition !== undefined) keeping.keep(feed, partition, resolved)
        return resolved
      }

      let root = rootOf(record)
      const pointers: PointerStep[] = [firstStep(name, record)]
      const feeds: SwarmFeedStep[] = []
      let indexDocument = DEFAULT_INDEX_DOCUMENT
      report?.(`Reading the site's index from ${sourceNamed}`)
      let errorDocument: string | undefined
      for (let hops = 0; ; hops++) {
        const entry = await lookup(root, '/', loaderFor(signal, source), limits.maxNodesPerLookup, false)
        const feed = feedOf(entry?.metadata)
        if (feed === undefined) {
          indexDocument = entry?.metadata?.['website-index-document'] ?? DEFAULT_INDEX_DOCUMENT
          errorDocument = entry?.metadata?.['website-error-document']
          break
        }
        if (hops >= limits.maxPointerHops) throw new ResolutionError('unverifiable', `more than ${String(limits.maxPointerHops)} feeds between a name and its content`)
        const resolved = await followFeed(feed)
        feeds.push(resolved.step)
        root = resolved.root
      }
      pieces?.flush()
      report = undefined
      options.log?.(`swarm: a site mounted in ${String(Date.now() - startedAt)} ms (${nodeNote(fromDisk)}, ${String(feeds.length)} feeds followed${keptNote(fromKept)}${fromDisk.checks.describe()}${diskNote(fromDisk.chunks)})`)
      let failedResource: string | undefined

      /** Only a lie or a broken limit fails DDOC; nobody answering, or a missing path, does not. */
      const noteFailure = (error: unknown, path: string): never => {
        if (error instanceof ResolutionError && error.failure === 'unverifiable') failedResource ??= path
        throw error
      }

      async function openUnchecked (path: string, range: GatherRange | undefined, openSignal: AbortSignal, fileSource: ChunkSource, manifestSource: ChunkSource): Promise<GatheredFile> {
        const segments = pathSegments(path)
        if (segments === undefined) throw new ResolutionError('not-found', `${path} is not a path this site can hold`)
        const load = loaderFor(openSignal, manifestSource)
        const directory = segments.length === 0 || path.endsWith('/')
        const base = segments.join('/')
        const asIndex = `${base === '' ? '' : `${base}/`}${indexDocument}`
        let served = directory ? asIndex : base
        let found = await lookup(root, served, load, limits.maxNodesPerLookup)
        if (found?.entry === undefined && !directory) {
          served = asIndex
          found = await lookup(root, served, load, limits.maxNodesPerLookup)
        }
        // The site's own page for a path it does not have, sent with the 404 a Swarm gateway gives it.
        let status: 404 | undefined
        if (found?.entry === undefined && errorDocument !== undefined && errorDocument !== '') {
          served = errorDocument
          found = await lookup(root, served, load, limits.maxNodesPerLookup)
          status = 404
        }
        if (found?.entry === undefined) throw new ResolutionError('not-found', `${path} is not in this site`)
        const file = await openFile(async (address) => await fileSource.get(address, openSignal, onRefusal), found.entry, { maxBytes: limits.maxBytesPerOpen, maxTreeDepth: limits.maxTreeDepth }, (parent, leaves) => fileSource.leaves(parent, leaves, openSignal, onRefusal))
        const declared = found.metadata?.['Content-Type']
        const contentType = declared !== undefined && CONTENT_TYPE.test(declared) && !HAS_EXTENSION.test(served) ? declared : undefined
        return {
          servedPath: `/${served}`,
          size: file.size,
          ...(status !== undefined && { status, rewritten: true as const }),
          ...(contentType !== undefined && { contentType }),
          body: file.read(status === undefined ? range : undefined)
        }
      }

      return {
        gatherer: 'swarm',
        root: { kind: 'swarm', cid: referenceCid(root) },
        pointers,
        feeds,
        hasNewer: () => newerKept,
        async open (path, range, openSignal = signal, openReport, _query, behind = false) {
          let file: GatheredFile
          const fileDisk = newTally()
          // The read a page step lists is counted on its own, so what the page's other files check is never said as the document's.
          const own = openReport === undefined ? undefined : new PieceTally(openReport, CHUNKS, () => sourceNamed, options.now)
          const say = waitingSaid(() => openReport)
          // The node's answer to the mount's ask is not its answer now, and every read of this file waits on one ask.
          const waitingOn = node.again()
          try {
            // A read only being kept for later gives way at the endpoints to one something waits on.
            const read = (tally: Tally): ChunkSource => {
              const source = sourceOf(tally, waitingOn, own, say)
              return behind ? source.behind() : source
            }
            file = await openUnchecked(path, range, openSignal, read(fileDisk), read(fromDisk))
          } catch (error) {
            return noteFailure(error, path)
          } finally {
            own?.flush()
          }
          const body = file.body
          const openedAt = Date.now()
          return {
            ...file,
            body: (async function * () {
              let read = 0
              try {
                for await (const part of body) {
                  read += part.length
                  yield part
                }
                if (read >= LOGGED_FILE_BYTES) options.log?.(`swarm: a file read, ${String(read)} bytes in ${String(Date.now() - openedAt)} ms${fileDisk.waitedMs === undefined ? '' : `, ${nodeNote(fileDisk)}`}${fileDisk.checks.describe()}${diskNote(fileDisk.chunks)}`)
              } catch (error) {
                noteFailure(error, path)
              } finally {
                own?.flush()
              }
            })()
          }
        },
        ddoc (): DdocReport {
          const seen = [...refusals]
          if (failedResource !== undefined) return { status: 'failed', resource: failedResource, refusals: seen }
          return { status: 'met', refusals: seen }
        }
      }
    }
  }
}
