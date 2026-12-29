// The three functions of `PROTOCOL_0_1` for `bzz://`, over the Swarm reader: `canonical` spells an address one way, `mount` fixes the content one page load reads and `read` answers a slice
// of a path. The reader is the verifying gatherer (`../library/gatherer.ts`): every chunk is hashed against its address, a feed update's signature is recovered against the
// feed's owner and the newest feed index seen is never stepped back from, so the bytes a read answers are the ones the address names whichever node sent them. The node is the one on this computer,
// reached at the loopback port the declaration lists; a call from the browser's own tab reads it in the partition the call is handed, so the chunks a site's page loads are kept for that site
// alone, in the page's own storage when it gives one (`kept-chunks.ts`), where a visited address or feed opens again with a node that answers nothing. The node's own store is one for every site, and a chunk it
// already retrieved may answer another site's read faster: nothing here keeps that out. A node that cannot be woken, or reached, ends the mount `unavailable` in the package's words, which is also what a site on a tunnel of its own is answered: the browser keeps the
// node's port from an instance on another route, so nothing is read from it directly.
import type { IntegrationCallContext } from '../../../contracts/index.js'
import { BlockCache } from '../../../protocols/gateways/cache.js'
import type { Fetch } from '../../../protocols/gateways/gateways.js'
import type { GatheredFile } from '../../../protocols/resolution/providers.js'
import { ResolutionError } from '../../../protocols/resolution/records.js'
import type { NameRecord } from '../../../protocols/resolution/records.js'
import type { FeedIndexStore } from '../library/feed.js'
import type { PartitionedFeedIndexes } from './feed-indexes.js'
import { createSwarmGatherer } from '../library/gatherer.js'
import type { SwarmGatherer, SwarmSite } from '../library/gatherer.js'
import type { SwarmLimits } from '../library/limits.js'
import type { StartNode } from '../library/node-wait.js'
import { contentTypeFor } from '../../../loader/serve/content-type.js'
import { SWARM_ENDPOINT, SWARM_SOURCE_NAME } from '../integration/declaration.js'
import { addressPointer, canonicalCid } from './address.js'
import { KeptChunkMemory } from './kept-chunks.js'
import type { KeptStore } from './kept-chunks.js'
import type { StepReport } from '../../../protocols/resolution/progress.js'

/** The mounts remembered at once: the bound the browser keeps on the ids it has been given. */
export const MAX_MOUNTS = 2048
/** The most words of a refusal or a detail: the contract's bound. */
const MAX_WORDS = 140
/** The sizes remembered for the paths of one mount, so a read past the end of a file answers without asking the content. */
const MAX_SIZES = 256
const MAX_WHOLE_BYTES = 16 * 1024 * 1024

const clip = (words: string): string => words.length <= MAX_WORDS ? words : `${words.slice(0, MAX_WORDS - 1)}…`
const refuse = (message: string): Error => Object.assign(new Error(message), { code: 'invalid' })

export interface RowOptions {
  /** How the reader reaches the node: a page gives the connection `orivonIntegration.net` lends it (`../integration/tcp-fetch.ts`), since the browser keeps every page's own `fetch` away from the node's port. Unset, the global `fetch`. */
  readonly fetch?: Fetch
  /** The newest feed index seen of each feed. */
  /** The indexes seen by mounts that have no space of their own. */
  readonly feedIndexes: FeedIndexStore
  /** The indexes seen in each space the browser hands a call, dropped with the space's chunks and feed updates. Unset, every mount uses `feedIndexes`. */
  readonly partitioned?: PartitionedFeedIndexes
  /** Starts the node when it sleeps and resolves once it can be read from; rejects in plain words when it will not serve. */
  readonly wake?: StartNode
  /** Where the chunks and feed updates the reader verified are kept between runs, for each space the browser hands a call. Unset, they are kept in memory for the life of the page. */
  readonly kept?: KeptStore
  /** Where the reader says what a mount and a large file read came to, in words and counts that name no address. Unset, it says nothing. */
  readonly log?: (line: string) => void
  /** The waits and bounds of the reader, where the defaults do not fit the surroundings. */
  readonly limits?: Partial<SwarmLimits>
  readonly endpoint?: string
  readonly newMountId?: () => string
  readonly maxMounts?: number
}

export interface SwarmRow {
  readonly canonical: (context: IntegrationCallContext, scheme: unknown, name: unknown) => Promise<unknown>
  readonly mount: (context: IntegrationCallContext, scheme: unknown, name: unknown, partition: unknown) => Promise<unknown>
  readonly read: (context: IntegrationCallContext, mountId: unknown, path: unknown, query: unknown, offset: unknown, length: unknown) => Promise<unknown>
  /** Drops what was kept for each partition the browser retired (for every one, with `cleared`), and the mounts made under it. Settles once the page's storage has committed the delete, and rejects when it did not. */
  readonly forget: (partitions: readonly string[], cleared?: boolean) => Promise<void>
}

function randomId (): string {
  const bytes = new Uint8Array(16)
  crypto.getRandomValues(bytes)
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

/** What a mount answers for each failure of the reader: chunks that fail their address are `unverifiable`, the contract's word for a source whose bytes fail their check, and never a refusal of the address. */
const PROBLEMS: Readonly<Record<string, 'not-found' | 'unavailable' | 'unsupported' | 'refused' | 'unverifiable'>> = { 'not-found': 'not-found', unavailable: 'unavailable', unsupported: 'unsupported', unverifiable: 'unverifiable', 'invalid-name': 'refused' }

/** What a read answers when the chunks it read fail their address: no byte, a 502, and the words of what failed, never a thrown error. */
const lied = (error: ResolutionError): object => ({ status: 502, headers: [], size: null, bytes: new Uint8Array(), end: true, problem: 'unverifiable', detail: clip(wordsFor(error)) })

/** A failure as the person is told it; what each source answered goes to the log. */
function wordsFor (error: ResolutionError): string {
  if (error.plain === undefined) return error.message
  console.warn(`[swarm] a load failed: ${error.plain.log}`)
  return error.plain.page
}

interface Mounted {
  readonly site: SwarmSite
  readonly sizes: Map<string, number>
  readonly partition: string | undefined
}

/** The reader over the node, shared by the protocol's page and the node's own page: one gatherer, one cache kept per partition, and the means to drop what was kept for the spaces the browser retired. */
export interface SwarmReader {
  readonly gatherer: SwarmGatherer
  /**
   * The listener each page gives `onForget`: every chunk, feed update and feed index kept for each of `partitions`, in memory and in the page's storage, is dropped, so a read of a deleted site's content asks the node again.
   * With `cleared` every one kept for any space is, whatever the stamp: all of it is kept under a stamp, and nothing the reader keeps is its own. What is held in memory goes before this returns;
   * the promise settles once the page's storage has committed the delete, and rejects when it did not, so the browser keeps owing the stamps.
   */
  readonly forget: (partitions: readonly string[], cleared?: boolean) => Promise<void>
}

export function createReader (options: Pick<RowOptions, 'fetch' | 'feedIndexes' | 'partitioned' | 'wake' | 'limits' | 'endpoint' | 'kept' | 'log'>): SwarmReader {
  const fetch: Fetch = options.fetch ?? (async (url, init) => await globalThis.fetch(url, { headers: init.headers, signal: init.signal }))
  const cache = new BlockCache()
  const kept = options.kept === undefined ? undefined : new KeptChunkMemory(options.kept)
  const memory = kept ?? cache
  const gatherer = createSwarmGatherer({
    fetch,
    endpoints: [options.endpoint ?? SWARM_ENDPOINT],
    feedIndexes: options.feedIndexes,
    ...(options.partitioned !== undefined && { feedIndexesFor: options.partitioned.of }),
    memory,
    ...(kept !== undefined && { keptUpdates: kept }),
    sourceName: SWARM_SOURCE_NAME,
    ...(options.wake !== undefined && { beforeMount: options.wake }),
    ...(options.log !== undefined && { log: options.log }),
    ...(options.limits !== undefined && { limits: options.limits })
  })
  return {
    gatherer,
    forget: async (partitions, cleared) => {
      // What the page keeps is the chunks and feed updates (`kept`, or the memory alone) and the feed floors (`partitioned`): the browser keeps owing the stamps unless every store that has rows committed its delete.
      const stored: Array<Promise<boolean>> = []
      if (cleared === true) {
        if (kept !== undefined) stored.push(kept.forgetAll())
        else cache.forgetAll()
        if (options.partitioned !== undefined) stored.push(options.partitioned.forgetAll())
      } else {
        if (kept !== undefined) stored.push(kept.forget(partitions))
        else for (const partition of partitions) cache.forget(partition)
        if (options.partitioned !== undefined) stored.push(options.partitioned.forget(partitions))
      }
      if (!(await Promise.all(stored)).every(Boolean)) throw new Error('what the reader kept was not deleted')
    }
  }
}

export function createSwarmRow (options: RowOptions): SwarmRow {
  const newMountId = options.newMountId ?? randomId
  const maxMounts = options.maxMounts ?? MAX_MOUNTS
  const reader = createReader(options)
  const mounts = new Map<string, Mounted>()

  /** The words of a node that cannot serve, as the error page shows them: only that failure is cured by another row. */
  const nodeFailure = (error: unknown, signal: AbortSignal): unknown => {
    if (signal.aborted) return new ResolutionError('unavailable', `${SWARM_SOURCE_NAME} did not find this site in time`)
    if (!(error instanceof ResolutionError) || error.failure !== 'unavailable') return error
    const failed = new ResolutionError('unavailable', `${SWARM_SOURCE_NAME} could not load this site: ${error.message}`)
    if (error.plain !== undefined) failed.plain = { page: `${SWARM_SOURCE_NAME} could not load this site. ${error.plain.page}`, log: error.plain.log }
    return failed
  }

  return {
    canonical: async (_context, scheme, name) => {
      if (scheme !== 'bzz') throw refuse(`not a scheme of this protocol: ${String(scheme).slice(0, 40)}`)
      try {
        return { name: canonicalCid(String(name)), refusal: null }
      } catch (error) {
        if (error instanceof ResolutionError && (error.failure === 'invalid-name' || error.failure === 'unsupported')) return { name: null, refusal: clip(error.message) }
        throw error
      }
    },

    mount: async (context, scheme, name, partition) => {
      if (scheme !== 'bzz') throw refuse(`not a scheme of this protocol: ${String(scheme).slice(0, 40)}`)
      const written = String(name)
      try {
        const cid = canonicalCid(written)
        if (cid !== written) return { mountId: null, identity: null, problem: 'refused', detail: clip(`bzz://${written.slice(0, 80)} is not in canonical form`) }
        const record: NameRecord = { type: 'contenthash', pointer: addressPointer(cid), provenance: { via: 'address' } }
        const keyed = typeof partition === 'string' && partition !== '' ? partition : undefined
        const site = await reader.gatherer.mount(written, [record], context.signal, keyed, { report: (line) => { context.progress(line) } }).catch((error: unknown) => { throw nodeFailure(error, context.signal) })
        const mountId = newMountId()
        mounts.set(mountId, { site, sizes: new Map(), partition: keyed })
        while (mounts.size > maxMounts) mounts.delete(mounts.keys().next().value as string)
        // The identity stays the address's, which a feed keeps across its updates and which names a pointer, never the content; the version is the update this mount resolved, which is what its pages are fetched under and the hash the browser files the page's score under.
        return { mountId, identity: `cid:${cid}`, version: site.root.cid, problem: null, detail: null }
      } catch (error) {
        const problem = error instanceof ResolutionError ? PROBLEMS[error.failure] : undefined
        if (problem === undefined) throw error
        return { mountId: null, identity: null, problem, detail: clip(wordsFor(error as ResolutionError)) }
      }
    },

    read: async (context, mountId, path, query, offset, length) => {
      const held = typeof mountId === 'string' ? mounts.get(mountId) : undefined
      if (held === undefined) throw refuse('not a mount of this protocol')
      const from = Number(offset)
      const count = Number(length)
      const where = String(path)
      const answered = await answerRead(held, where, String(query), from, count, context.signal, (line) => { context.progress(line) })
      // The look for a newer update runs after the mount, so any read may be the first to see it found: the browser mounts again for the next page load once one has said so.
      return held.site.hasNewer?.() === true ? { ...answered, newer: true } : answered
    },

    forget: (partitions, cleared) => {
      const gone = new Set(partitions)
      const done = reader.forget(partitions, cleared)
      // A mount with a space is one a stamp named: a clear ends every one of them, and a mount with none is the browser's own.
      for (const [id, held] of mounts) if (held.partition !== undefined && (cleared === true || gone.has(held.partition))) mounts.delete(id)
      return done
    }
  }
}

/** One read's answer, from the mount's site: the bytes, a bare 404 for a path the content does not hold, or the words of chunks that fail their address. */
async function answerRead (held: Mounted, where: string, query: string, from: number, count: number, signal: AbortSignal, report: StepReport): Promise<object> {
  const key = `${where}?${query}`
  const known = held.sizes.get(key)
  if (known !== undefined && from >= known) return { status: 200, headers: [{ name: 'content-type', value: contentTypeFor(where) }], size: known, bytes: new Uint8Array(), end: true }
  try {
    const file = await held.site.open(where, { start: from, end: from + count - 1 }, signal, report, query)
    return await answerOf(file, where, query, from, count, held.sizes, key)
  } catch (error) {
    if (error instanceof ResolutionError && error.failure === 'unverifiable') return lied(error)
    if (!(error instanceof ResolutionError) || error.failure !== 'not-found') throw error
    // A path the content does not hold is a bare 404: the words a page reads of a missing file are the browser's, never bytes that look like content.
    return { status: 404, headers: [], size: null, bytes: new Uint8Array(), end: true }
  }
}

/** The bytes of `body` up to `limit`, ending the stream when it is reached. */
export async function collect (body: AsyncIterable<Uint8Array>, limit: number): Promise<Uint8Array> {
  const parts: Uint8Array[] = []
  let total = 0
  for await (const part of body) {
    parts.push(part)
    total += part.length
    if (total >= limit) break
  }
  const joined = new Uint8Array(total)
  let at = 0
  for (const part of parts) { joined.set(part, at); at += part.length }
  return joined.length > limit ? joined.subarray(0, limit) : joined
}

/** One read's answer from a gathered file: a slice of a sized file; any other status whole. */
async function answerOf (file: GatheredFile, path: string, query: string, offset: number, count: number, sizes: Map<string, number>, key: string): Promise<object> {
  const status = file.status ?? 200
  // A folder is read at its slash form, or the relative addresses of its index page resolve against the folder above. A page a rule of the site chose stays where it was asked.
  if (status === 200 && file.rewritten !== true && file.servedPath.endsWith('/index.html') && !path.endsWith('/') && !path.endsWith('/index.html')) {
    return { status: 301, headers: [{ name: 'location', value: `${path}/${query === '' ? '' : `?${query}`}` }], size: 0, bytes: new Uint8Array(), end: true }
  }
  const type = file.headers?.['content-type'] ?? file.contentType ?? contentTypeFor(file.servedPath)
  const headers = [{ name: 'content-type', value: type }, ...Object.entries(file.headers ?? {}).filter(([name]) => name !== 'content-type').map(([name, value]) => ({ name, value }))]
  if (status !== 200) {
    const whole = await collect(file.body, MAX_WHOLE_BYTES)
    const bytes = whole.subarray(offset, offset + count)
    return { status, headers, size: whole.length, bytes, end: offset + bytes.length >= whole.length }
  }
  const bytes = await collect(file.body, count)
  if (sizes.size >= MAX_SIZES) sizes.delete(sizes.keys().next().value as string)
  sizes.set(key, file.size)
  return { status, headers, size: file.size, bytes, end: offset + bytes.length >= file.size }
}
