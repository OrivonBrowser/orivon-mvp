// The IPFS DataGatherer: from a name's records to a mounted site whose every
// served byte was verified, with the DDOC report of its mount.

import { ResolutionError } from '../../../protocols/resolution/records.js'
import type { NameRecord, PointerStep } from '../../../protocols/resolution/records.js'
import type { DataGatherer, DdocReport, MountHints, MountedSite, Refusal } from '../../../protocols/resolution/providers.js'
import type { StepReport } from '../../../protocols/resolution/progress.js'
import { BlockSource } from './blockstore.js'
import { BlockCache, NO_BLOCK_MEMORY } from '../../../protocols/gateways/cache.js'
import type { BlockMemory } from '../../../protocols/gateways/cache.js'
import type { ResolveTxt } from '../../../protocols/resolution/dnslink.js'
import { GatewayPool } from '../../../protocols/gateways/gateways.js'
import type { Fetch } from '../../../protocols/gateways/gateways.js'
import { resolveIpnsKey } from './ipns.js'
import type { SequenceStore, VerifiedIpnsRecord } from './ipns.js'
import { recordOrKept } from './kept-record.js'
import type { KeptRecords } from './kept-record.js'
import { retryOn } from './block-fetch.js'
import { DEFAULT_LIMITS, lengthened } from './limits.js'
import type { IpfsLimits } from './limits.js'
import { retryWhileWanted } from '../../../protocols/gateways/fetch-passes.js'
import type { PatientRetry } from '../../../protocols/gateways/fetch-passes.js'
import type { RoutePace } from '../../../protocols/route-pace.js'
import { PieceTally, hostOf } from '../../../protocols/resolution/piece-tally.js'
import { followable, followPointer } from './pointers.js'
import { firstStep } from '../../../protocols/resolution/pointer-chain.js'
import type { FollowedStep, IpnsRecordStep, PointerResolvers } from './pointers.js'
import { holdingBlock, probeRoot } from './root-probe.js'
import { folderEntries } from './folder-entries.js'
import { statPath } from './stat-path.js'
import { openPath } from './unixfs.js'
import type { MountMemory } from './unixfs.js'
import { checkCidAccepted } from './verify-block.js'

export interface IpfsGathererOptions {
  readonly fetch: Fetch
  readonly gateways: readonly string[]
  /** w3name-style services, asked for an IPNS record after the gateways, and by a local node only once it has given none; a function is read at each lookup, for a list the person can change while the host runs. */
  readonly ipnsNameServices?: readonly string[] | (() => readonly string[])
  readonly resolveTxt: ResolveTxt
  readonly ipnsSequences: SequenceStore
  /** The time IPNS records are judged by (`IpnsSources.now`). */
  readonly ipnsNow?: () => number
  /** The records to open a name by when nobody answers with one. Unset for a reader that must say what a name points to now, or that nobody does. */
  readonly keptRecords?: KeptRecords
  readonly limits?: Partial<IpfsLimits>
  /**
   * `gateways` is the one node Orivon runs on this computer, not public gateways: a bad answer
   * costs it a pause rather than the session, a 5xx is its answer that it found nothing, its one endpoint takes the
   * concurrency three gateways would, and its waits are sized for the lookups it makes itself.
   */
  readonly localNode?: boolean
  /** The route these requests travel, which stretches every wait the limits below were written for. Direct when unset. */
  readonly route?: RoutePace
  /**
   * For a local node that keeps blocks between runs: the header and the key a mount in a partition sends it, on every
   * request to `gateways` and to no other source, so the node's store holds what each partition fetched apart from
   * every other's and never a plain origin. A mount with no partition sends none, and the node then keeps nothing.
   */
  readonly storeKey?: { readonly header: string, readonly key: (partition: string) => string }
  /** How a load that is watched names this source in the lines it reports, in the words a person reads. Unset: the node by its row's name, a gateway by its host. */
  readonly sourceName?: string
  /** The clock the pace of those lines follows. Default: the system's. */
  readonly now?: () => number
}

/** What IPFS's pieces are called in a progress line. */
const BLOCKS = { one: 'block', many: 'blocks' } as const
/** What a line names the gateways before one has sent a block. */
const GATEWAYS_NAME = 'public gateways'
/** What a progress line calls the node Orivon runs. */
const NODE_SOURCE_NAME = "Orivon's IPFS node"

/** The block reads one reader has open at the node: half of the node's request places (`node/config.ts`, which the sum of every reader's limit is held to). The node answers what it holds over kept loopback connections at once, so reading few at a time only queues a page's files behind each other. */
export const LOCAL_NODE_CONCURRENCY = 48
/**
 * What one partition's block fetches hold of the node's slots at once: a third, so a site whose lookups hang (a block nobody
 * serves is asked for up to `LOCAL_NODE_BLOCK_TIMEOUT_MS`) leaves the other two thirds to the rest, and three partitions
 * must each hang to fill them. A share is a fixed bound, not a loan: a slot lent while nobody else asked is held by a hung
 * lookup when someone does, and nothing takes it back. A partition reading alone is held to it too.
 */
export const LOCAL_NODE_PARTITION_CONCURRENCY = Math.max(1, Math.floor(LOCAL_NODE_CONCURRENCY / 3))

/** The one partition every fetch that carries none shares, so requests with no site named hold a third of the node's slots together; it matches no partition a site can have. */
const UNKEPT = 'unkept'
/** How long a local node that sent a bad block is not asked again. */
export const LOCAL_NODE_QUARANTINE_MS = 30_000
/**
 * How long a block may take from a local node. Measured against the real node: a block with a provider arrives in
 * 0.3 to 2.3 s, and a lookup that finds nothing ends in 25 to 93 s with a 404 or 504. Forty-five seconds is about
 * twenty times the slowest success and ends a hopeless lookup well before its worst case; the node remembers an
 * empty lookup for 30 s, so asking again within that answers at once.
 */
export const LOCAL_NODE_BLOCK_TIMEOUT_MS = 45_000
/**
 * How long the real node holds on to a failed lookup, and so how long a block it could not give is not asked for
 * again: it remembers an empty lookup for about 30 s and answers it again at once, and a peer that cuts the first
 * handshake makes it mark every provider bad for 30 s, answering a misleading instant 404 meanwhile. Two seconds
 * more than that, so the retry never lands on the last moment of the memory.
 */
export const LOCAL_NODE_MISS_MEMORY_MS = 32_000
/**
 * A block the node could not give is asked for again, a file's page loading whole instead of missing its
 * stylesheet. Twice: a lookup the memory made fail instantly is cured by one wait; a second covers a network
 * that only just connected. A retry starts no later than 90 s after the first try began: two quick failures
 * (0 s, 32 s, 64 s) get both retries, a first try that spent its whole 45 s timeout gets one (45 s + 32 s),
 * and no file waits longer than about two minutes (77 s + a last 45 s) before it is called missing.
 */
export const LOCAL_NODE_BLOCK_RETRY: PatientRetry = { waitMs: LOCAL_NODE_MISS_MEMORY_MS, maxRetries: 2, startByMs: 90_000 }
/** How long an IPNS record may take from a local node on a direct connection (about 10 s measured): short enough that a name service is asked within a mount's 45 s when the node has nothing. A slower route stretches it, as it does every wait here. */
export const LOCAL_NODE_RECORD_TIMEOUT_MS = 15_000

const DNSLINK_LABEL = /^_dnslink\./i
function loadable (records: readonly NameRecord[]): NameRecord | undefined {
  return records.find((r) => followable(r.pointer))
}

/** What an IPFS mount is rooted at: the CIDv1 in base32 whose blocks every served byte was checked against. The package that reads the mount tells the host the identity `cid:<cid>`; no root of this shape crosses to the host. */
export interface IpfsRoot {
  readonly kind: 'ipfs'
  readonly cid: string
}

/** What this gatherer mounts: a site rooted at the CID it was read from, with, besides the chain the host reports (`pointers`), the signed record of each IPNS key it followed on the way, which only the IPFS package reads. */
export type IpfsSite = Omit<MountedSite, 'root'> & { readonly root: IpfsRoot, readonly records: readonly IpnsRecordStep[] }

/** A mounted site that can also be read with more patience: `within` is the same site (its blocks, memory and verdicts) waiting `patienceMs` for a block's first byte when that is longer than the gatherer waits (`lengthened`). */
export type PatientSite = IpfsSite & { readonly within: (patienceMs: number) => IpfsSite }

/** What `createIpfsGatherer` makes: a gatherer that can also drop the blocks it kept for one partition, or for every one. */
export type IpfsGatherer = Omit<DataGatherer, 'mount'> & {
  readonly mount: (...args: Parameters<DataGatherer['mount']>) => Promise<PatientSite>
  readonly forget: (partition: string) => void
  readonly forgetAll: () => void
  /** Changes whenever the blocks kept for `partition` are dropped, so a caller that began before a forget can tell (`BlockCache.epoch`). */
  readonly epoch: (partition: string) => number
}

export function createIpfsGatherer (options: IpfsGathererOptions): IpfsGatherer {
  const local = options.localNode === true
  const limits: IpfsLimits = { ...DEFAULT_LIMITS, ...(local && { perGatewayConcurrency: LOCAL_NODE_CONCURRENCY, perPartitionConcurrency: LOCAL_NODE_PARTITION_CONCURRENCY, blockTimeoutMs: LOCAL_NODE_BLOCK_TIMEOUT_MS, recordTimeoutMs: LOCAL_NODE_RECORD_TIMEOUT_MS, blockRetry: LOCAL_NODE_BLOCK_RETRY }), ...options.limits }
  const pool = new GatewayPool(options.gateways, limits.perGatewayConcurrency, Date.now, { ...(local && { lieQuarantineMs: LOCAL_NODE_QUARANTINE_MS, serverErrorsAreAnswers: true, refusalIsAnswer: true }), ...(limits.perPartitionConcurrency !== undefined && { partitionShare: limits.perPartitionConcurrency, partitionShareFixed: true }), ...(options.route !== undefined && { route: options.route }) })
  const cache = new BlockCache()
  const nodeOrigins = new Set(options.gateways.map((gateway) => new URL(gateway).origin))

  /** The cache for one mount: a block it fetches is kept only while the blocks kept for its partition were not dropped since it began, so a fetch in flight at a forget keeps nothing under the stamp. */
  const keptWhileUnforgotten = (partition: string): BlockMemory => {
    const began = cache.epoch(partition)
    return {
      remember: (at, key, block) => { if (cache.epoch(at) === began) cache.remember(at, key, block) },
      recall: (at, key) => cache.recall(at, key),
      share: (at, key, start) => cache.share(at, key, start)
    }
  }

  /** The fetch a mount in `partition` uses: with the partition's store key on each request to the node, and nothing added anywhere else. */
  const fetchFor = (partition: string | undefined): Fetch => {
    const keyed = options.storeKey
    if (keyed === undefined || partition === undefined) return options.fetch
    const value = keyed.key(partition)
    return async (url, init) => await options.fetch(url, nodeOrigins.has(new URL(url).origin) ? { ...init, headers: { ...init.headers, [keyed.header]: value } } : init)
  }

  /** The name a progress line gives the source: the one it was configured with, the node by its row's name, or the gateway that sent the last block. */
  const sourceNamed = (answeredBy: string | undefined): string =>
    options.sourceName ?? (local ? NODE_SOURCE_NAME : answeredBy === undefined ? GATEWAYS_NAME : hostOf(answeredBy) ?? GATEWAYS_NAME)

  const resolversFor = (fetch: Fetch, report: StepReport | undefined, waits: IpfsLimits): PointerResolvers => ({
    ipns: async (key: string, signal: AbortSignal, onRefusal: (refusal: Refusal) => void) => {
      report?.('Looking up the IPNS record')
      const named = options.ipnsNameServices
      const once = async (until: AbortSignal = signal): Promise<VerifiedIpnsRecord> => await resolveIpnsKey(key, fetch, { pool, nameServices: typeof named === 'function' ? named() : named ?? [], nameServicesAfter: local, ...(options.ipnsNow !== undefined && { now: options.ipnsNow }) }, options.ipnsSequences, waits, until, onRefusal)
      // A node that found no record answers the same for as long as it remembers the miss, as it does for a block.
      const patiently = async (): Promise<VerifiedIpnsRecord> => waits.blockRetry === undefined ? await once() : await retryWhileWanted(async () => await once(), retryOn(waits.blockRetry, pool.route), () => pool.now(), signal)
      if (options.keptRecords === undefined) return await patiently()
      return await recordOrKept({ key, once, patiently, highest: options.ipnsSequences.highest(key), now: options.ipnsNow ?? Date.now, wait: (ms) => pool.route.wait(ms), recordMs: waits.recordTimeoutMs ?? waits.blockTimeoutMs, report, signal }, options.keptRecords)
    },
    resolveTxt: report === undefined
      ? options.resolveTxt
      : Object.assign(async (name: string, signal: AbortSignal) => {
        if (DNSLINK_LABEL.test(name)) report(`Reading the DNSLink of ${name.replace(DNSLINK_LABEL, '')}`)
        return await options.resolveTxt(name, signal)
      }, options.resolveTxt.refuses === undefined ? {} : { refuses: options.resolveTxt.refuses }),
    maxHops: limits.maxPointerHops
  })

  return {
    id: 'ipfs',
    forget: (partition) => { cache.forget(partition) },
    forgetAll: () => { cache.forgetAll() },
    epoch: (partition) => cache.epoch(partition),
    supports: (records) => loadable(records) !== undefined,
    async mount (name, records, signal = new AbortController().signal, partition?: string, hints?: MountHints): Promise<PatientSite> {
      const fetch = fetchFor(partition)
      const waits = lengthened(limits, hints?.patienceMs)
      const report = hints?.report
      const tally = report === undefined ? undefined : new PieceTally(report, BLOCKS, sourceNamed, options.now)
      let source = partition === undefined ? new BlockSource(fetch, pool, waits, NO_BLOCK_MEMORY, UNKEPT, tally) : new BlockSource(fetch, pool, waits, keptWhileUnforgotten(partition), partition, tally)
      const record = loadable(records)
      if (record === undefined) throw new ResolutionError('unsupported', `no record of ${name} names IPFS content`)
      const refusals: Refusal[] = []
      const onRefusal = (refusal: Refusal): void => { refusals.push(refusal) }
      const { root, steps } = await followPointer(record.pointer, resolversFor(fetch, report, waits), signal, onRefusal)
      try {
        checkCidAccepted(root)
      } catch (error) {
        throw new ResolutionError('unsupported', (error as Error).message)
      }
      // With another row or value to fall back on, content is taken only once its root is served: the walk moves on only from a mount that fails.
      if (hints?.fallback === true) {
        report?.(`Asking ${sourceNamed(undefined)} for the first block`)
        const held = await probeRoot(source, root, record.pointer.kind === 'dnslink' ? record.pointer.target : undefined, signal, onRefusal)
        tally?.flush()
        if (partition === undefined) source = new BlockSource(fetch, pool, waits, holdingBlock(root.toString(), held), UNKEPT, tally)
      }
      const pointers: PointerStep[] = [firstStep(name, record), ...steps.filter((step): step is Extract<FollowedStep, { step: 'dnslink' }> => step.step === 'dnslink')]
      const keyRecords = steps.filter((step): step is IpnsRecordStep => step.step === 'ipns-record')
      let failedResource: string | undefined
      const memory: MountMemory = {}
      // The mount's step ends with the mount: a read handed no report counts nowhere, and nothing the site keeps holds the load's step alive.
      const counted = source.counting(undefined)

      /** Only a lie or a broken limit fails DDOC; nobody answering, or a missing path, does not. */
      const noteFailure = (error: unknown, path: string): never => {
        if (error instanceof ResolutionError && error.failure === 'unverifiable') failedResource ??= path
        throw error
      }

      const siteOver = (reading: BlockSource): IpfsSite => ({
        gatherer: 'ipfs',
        root: { kind: 'ipfs', cid: root.toV1().toString() },
        pointers,
        records: keyRecords,
        async open (path, range, openSignal = signal, openReport, _query, behind = false) {
          // The read a page step lists is counted on its own, so what the page's other files check is never said as the document's.
          const own = openReport === undefined ? undefined : new PieceTally(openReport, BLOCKS, sourceNamed, options.now)
          // A read only being kept for later gives way at the gateways to one something waits on.
          const reader = behind ? reading.behind() : reading
          let file
          try {
            file = await openPath(own === undefined ? reader : reader.counting(own), root, path, range, openSignal, onRefusal, memory)
          } catch (error) {
            return noteFailure(error, path)
          } finally {
            own?.flush()
          }
          const body = file.body
          return {
            servedPath: file.servedPath,
            size: file.size,
            ...(file.contentType !== undefined && { contentType: file.contentType }),
            ...(file.listing === true && { listing: true as const }),
            ...(file.status !== undefined && { status: file.status }),
            ...(file.location !== undefined && { location: file.location }),
            ...(file.rewritten === true && { rewritten: true as const }),
            body: (async function * () {
              try {
                yield * body
              } catch (error) {
                noteFailure(error, path)
              } finally {
                own?.flush()
              }
            })()
          }
        },
        async folder (path, folderSignal = signal) {
          try {
            return await folderEntries(reading, root, path, folderSignal, onRefusal)
          } catch (error) {
            return noteFailure(error, path)
          }
        },
        async stat (path, statSignal = signal) {
          try {
            return await statPath(reading, root, path, statSignal, onRefusal)
          } catch (error) {
            return noteFailure(error, path)
          }
        },
        ddoc (): DdocReport {
          const seen = [...refusals]
          if (failedResource !== undefined) return { status: 'failed', resource: failedResource, refusals: seen }
          return { status: 'met', refusals: seen }
        }
      })
      return Object.assign(siteOver(counted), { within: (patienceMs: number): IpfsSite => siteOver(counted.within(patienceMs)) })
    }
  }
}
