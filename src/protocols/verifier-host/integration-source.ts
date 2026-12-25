// The load-order rows installed integrations brought that run as pages: a site is read from the source one 1 MiB chunk at a time, through
// main (`gather-asker.ts`), and nothing the source says is taken on trust beyond what the core's checks (`standards/record-identity.ts`) allow.
// Rationale: README.md's Design notes.

import { randomBytes } from 'node:crypto'
import { canonicalAssetPath } from '../../broker/policy/canonical-path.js'
import { bundleTreeFromLeaves } from '../../broker/policy/bundle-hash.js'
import { DDOC_PATH, MAX_DDOC_BYTES, parseDdocDeclaration } from '../../loader/ddoc-declaration.js'
import { leafOf } from '../../loader/leaf-hash.js'
import { recordTypeDefinition } from '../../standards/record-types/index.js'
import type { LoadSource } from '../protocol.js'
import { BUILTIN_ROW_IDS, isRowId } from '../resolution/load-order.js'
import type { ContentPointer, NameRecord, PointerStep, RecordType } from '../resolution/records.js'
import { IDENTITY_TEXT, ResolutionError } from '../resolution/records.js'
import { firstStep } from '../resolution/pointer-chain.js'
import type { StepReport } from '../resolution/progress.js'
import { recordTypeOf } from '../resolution/walk.js'
import type { DataGatherer, DdocReport, GatherRange, GatheredFile, MountedSite, Refusal } from '../resolution/providers.js'
import { GatherCallFailed } from './gather-asker.js'
import { askedWhileArriving } from './moving-call.js'
import type { GatherAsker } from './gather-asker.js'
import { currentMount } from './mount-progress.js'
import { callDeadlineMs } from './pace.js'
import { pageOriginOf, partitionOnRoute, partitionStoreKey } from './partition-key.js'
import { DIRECT_ROUTE } from '../route-pace.js'
import type { RoutePace } from '../route-pace.js'
import { inertContentType, servedContentType } from './served-type.js'
import type { ByteBudget } from './record-source.js'
import { BufferBudget, MAX_BUFFERED_BYTES } from './serve/buffer-budget.js'
import {
  MAX_ENDPOINT_SOURCES, MAX_ENDPOINT_SOURCE_NAME, MAX_GATHER_HOPS, MAX_GATHER_MS, MAX_GATHER_PATH, MAX_GATHER_READ_BYTES, MAX_GATHER_REFUSALS, MAX_GATHER_VALUE, MAX_MOUNT_ID, PAGE_SOURCE_RECORD_TYPES,
  clipMessage
} from './protocol.js'
import type { FetchRoute, GatherCall, GatherSource, HostConfig, PageSourceRecordType } from './protocol.js'

/** The most one file may weigh, whichever way it is read: 512 MiB is 512 chunks, which one load's bucket of internal calls (1024) holds with room for the calls around it. */
export const MAX_GATHER_FILE_BYTES = 512 * 1024 * 1024

/** How many calls one row has outstanding at once, so a page loading many files at once cannot fill the calls in flight main allows one provider of the code. */
const CALLS_AT_ONCE = 8
/** The chunks one mount keeps for the request that follows the one that read them (a size query, then a range), and for how long. */
const KEPT_CHUNKS = 4
const KEPT_MS = 10_000
/** How long a file read whole to be checked waits for room in the budget. */
const BUDGET_WAIT_MS = 10_000
/** What a mount and a read are waited on, written for a direct connection: a call on a route waits as long as the route's pace stretches them to (`callDeadlineMs`), and a direct one exactly this. */
const MOUNT_DEADLINE_MS = 30_000
const READ_DEADLINE_MS = 30_000
const REPORT_DEADLINE_MS = 10_000
const MOUNT_ID = /^[\x21-\x7e]{1,64}$/
const SHOWN_TEXT = /^[\x20-\x7e]{1,1024}$/
const INDEX = 'index.html'

/** What the person is told when a source that runs as a page would serve a site whose tunnel has no address to leave by. */
export const INTEGRATION_NOT_TUNNELLED = 'this source runs as a page, and the tunnel this website is on has no address to carry its requests; set the address of the tunnel in Settings under Tunnels, or turn the tunnel off for the site, to load it from this source'

/** What the person is told when an integration reads a program on this computer (a node), which keeps the route it was started with, for a website that has a tunnel on by itself. */
export const NODE_NOT_TUNNELLED = 'this source reads a program on this computer that runs outside the tunnel, and a website that has a tunnel on by itself is not read through it; turn the tunnel off for the site, or put the whole browser on that tunnel and turn on "Use tunnel to run network nodes" in Settings, to load it from this source'

const unavailable = (message: string): ResolutionError => new ResolutionError('unavailable', clipMessage(message))
const fault = (message: string): ResolutionError => new ResolutionError('unverifiable', clipMessage(message), true)

/** The value of `pointer` in the one spelling the record type's identifiers use, which a source is mounted with; undefined when the type does not load this pointer. */
export function gatherValueOf (type: PageSourceRecordType, pointer: ContentPointer): string | undefined {
  if (pointer.kind !== 'content' || pointer.type !== type) return undefined
  // The prefix of an identity is dropped, except for a spelling whose identity carries what the value needs (an info-hash's version).
  return recordTypeDefinition(type)?.content?.spelling === 'info-hash' ? pointer.identity : pointer.identity.slice(pointer.identity.indexOf(':') + 1)
}

/** The party a call is made on behalf of: a name cut down to what a metering key and a progress line may carry. */
function partyOf (name: string): string {
  return `load of ${name.toLowerCase().replace(/[^a-z0-9.-]/g, '-').slice(0, 253) || 'site'}`
}

interface Shaped { readonly [key: string]: unknown }
const isObject = (value: unknown): value is Shaped => typeof value === 'object' && value !== null && !Array.isArray(value)

/** What a source said of how it checked its files, as far as the host reads it. */
interface SourceAccount {
  readonly status: 'met' | 'unchecked' | 'failed'
  readonly resource?: string
  readonly refusals: readonly string[]
}

function accountOf (value: unknown): SourceAccount {
  if (!isObject(value)) throw fault('it reported on its files in a shape that is not one')
  const { status, resource, refusals } = value
  if (status !== 'met' && status !== 'unchecked' && status !== 'failed') throw fault('it reported a status that is not one')
  if (resource !== undefined && (typeof resource !== 'string' || !SHOWN_TEXT.test(resource))) throw fault('it named a resource that is not text a path can be')
  if (!Array.isArray(refusals) || refusals.length > MAX_GATHER_REFUSALS || !refusals.every((item) => typeof item === 'string' && SHOWN_TEXT.test(item))) throw fault('it listed refusals that are not a short list of paths')
  return { status, ...(resource !== undefined && { resource }), refusals: refusals as string[] }
}

interface Mounted {
  readonly mountId: string
  readonly identity: string | undefined
  readonly account: SourceAccount
}

function mountedOf (value: unknown): Mounted {
  if (!isObject(value)) throw fault('it answered a mount in a shape that is not one')
  const { mountId, identity, pointers, ddoc } = value
  if (typeof mountId !== 'string' || !MOUNT_ID.test(mountId) || mountId.length > MAX_MOUNT_ID) throw fault('it chose a mount id that is not a short word')
  if (identity !== null && (typeof identity !== 'string' || !IDENTITY_TEXT.test(identity))) throw fault('it reported an identity that is not text a score provider files content under')
  if (!Array.isArray(pointers) || pointers.length > MAX_GATHER_HOPS || !pointers.every(isObject)) throw fault('it reported hops in a shape that is not a short list')
  return { mountId, identity: identity ?? undefined, account: accountOf(ddoc) }
}

interface Chunk {
  readonly found: boolean
  readonly servedPath: string
  readonly size: number
  readonly contentType: string | undefined
  readonly bytes: Uint8Array
}

const NOT_FOUND: Chunk = { found: false, servedPath: '', size: 0, contentType: undefined, bytes: new Uint8Array(0) }

/** A read's answer: whole and in bounds, or a source fault. `asked` is what was asked, so a source cannot hand back more. */
function chunkOf (value: unknown, asked: { readonly offset: number, readonly length: number }): Chunk {
  if (!isObject(value)) throw fault('it answered a read in a shape that is not one')
  if (value['found'] === false) return NOT_FOUND
  const { servedPath, size, contentType, bytes } = value
  if (value['found'] !== true || typeof servedPath !== 'string' || typeof size !== 'number' || !Number.isSafeInteger(size) || size < 0 || !(bytes instanceof Uint8Array)) throw fault('it answered a read in a shape that is not one')
  if (servedPath.length > MAX_GATHER_PATH || servedPath.endsWith('/') || canonicalAssetPath(`https://site.invalid${servedPath}`) !== servedPath) throw fault('it served a file under a path that is not one')
  if (contentType !== undefined && (typeof contentType !== 'string' || contentType.length > 128)) throw fault('it typed a file with text that is not a type')
  if (size > MAX_GATHER_FILE_BYTES) throw unavailable(`${servedPath} is larger than the ${String(MAX_GATHER_FILE_BYTES)} bytes read of one file`)
  if (bytes.length > asked.length || bytes.length > Math.max(0, size - asked.offset)) throw fault(`it sent more of ${servedPath} than was asked for or than the file holds`)
  return { found: true, servedPath, size, contentType, bytes }
}

/** A read main refused: it holds the mount no longer (the browser retired its space), or the source is off. `refusal` is what the load is told when a new mount does not answer the read either. */
class MountEnded extends Error {
  constructor (readonly refusal: ResolutionError) { super(refusal.message) }
}

const hasExtension = (path: string): boolean => (path.split('/').pop() ?? '').includes('.')

/** At most `max` jobs run at once; the rest wait their turn, and one that stops waiting leaves the line. */
function limiter (max: number): <T>(job: () => Promise<T>, signal: AbortSignal | undefined) => Promise<T> {
  let running = 0
  const waiting: (() => void)[] = []
  const next = (): void => {
    const waiter = waiting.shift()
    if (waiter === undefined) running--
    else waiter()
  }
  return async (job, signal) => {
    signal?.throwIfAborted()
    if (running >= max) {
      await new Promise<void>((resolve, reject) => {
        const turn = (): void => {
          signal?.removeEventListener('abort', leave)
          resolve()
        }
        const leave = (): void => {
          const at = waiting.indexOf(turn)
          if (at >= 0) waiting.splice(at, 1)
          reject(signal?.reason)
        }
        waiting.push(turn)
        signal?.addEventListener('abort', leave, { once: true })
      })
    } else {
      running++
    }
    try {
      return await job()
    } finally {
      next()
    }
  }
}

export interface IntegrationSourceOptions {
  readonly source: GatherSource
  readonly asker: GatherAsker
  /** The profile's salt, with which the key of a profile space is made. */
  readonly salt: string
  /** What a file read whole to be checked is held against, by the partition that mounted the site. */
  readonly budget?: ByteBudget
  /** How the profile of the sites it mounts reaches the network (absent: directly): the source is told another key for the same profile space on each route. */
  readonly route?: FetchRoute
  /** The pace of `route` (`pace.ts`), which stretches a mount's and a read's wait. Absent: a direct connection's. */
  readonly pace?: RoutePace
}

/** One gatherer for one installed source: it loads the records of its type from the source and reports only what survives the core's checks. */
export function createIntegrationSource (options: IntegrationSourceOptions): DataGatherer {
  const { source, asker, salt, route = 'direct', pace = DIRECT_ROUTE } = options
  const mountMs = callDeadlineMs(pace, MOUNT_DEADLINE_MS, true)
  const budget = options.budget ?? new BufferBudget()
  const wholeMax = MAX_BUFFERED_BYTES
  const turn = limiter(CALLS_AT_ONCE)

  const record = (records: readonly NameRecord[]): NameRecord | undefined =>
    records.find((candidate) => recordTypeOf(candidate) === source.record && gatherValueOf(source.record, candidate.pointer) !== undefined)

  /**
   * `report`, when given, is the step the source's lines of what it is doing for this call are shown on. `origin`, on a mount, is the website whose space `partition` stands for: main hands the source the stamp of it, with the generation of the site.
   * Every call names the tunnel the source's profile uses, so main asks the source on that tunnel and no call leaves by another.
   */
  const ask = async (call: GatherCall, onBehalfOf: string, partition: string, deadlineMs: number, signal: AbortSignal | undefined, report?: StepReport, origin?: string, unspaced = false, longestMs?: number): Promise<unknown> => {
    return await turn(async () => {
      try {
        return await asker.ask({ row: source.row, call, onBehalfOf, partition, deadlineMs, ...(origin === undefined ? {} : { origin }), ...(unspaced ? { unspaced: true as const } : {}), ...(route === 'direct' ? {} : { route }), ...(report === undefined ? {} : { report }), ...(longestMs === undefined ? {} : { longestMs }) }, signal)
      } catch (error) {
        if (error instanceof GatherCallFailed) {
          const failed = unavailable(`${source.name}: ${error.code === 'timeout' ? 'did not answer in time' : `could not answer (${error.code})`}`)
          // A mount that is refused is a source switched off or gone: no reload of the page would be answered differently.
          if (error.code === 'denied' && call.fn === 'mount') failed.lasting = true
          throw error.code === 'denied' && call.fn === 'read' ? new MountEnded(failed) : failed
        }
        throw error
      }
    }, signal)
  }

  return {
    id: source.row,
    checksDdoc: true,
    supports: (records) => record(records) !== undefined,
    async mount (name, records, mountSignal, partition, hints): Promise<MountedSite> {
      const named = record(records)
      if (named === undefined) throw new ResolutionError('unsupported', `no record of ${name} is one ${source.name} loads`)
      const value = gatherValueOf(source.record, named.pointer) as string
      if (value.length > MAX_GATHER_VALUE) throw new ResolutionError('unsupported', `${name}'s ${source.record} record is longer than a source is asked about`)
      // A mount with no partition keeps nothing: a key that is new every time lets the source file nothing under one it has seen. Two reads have none: the shell's own read of a site whose entry holds nothing it may serve, and a page's read of another site that no space was named for; main hands the source a throwaway space for either, and no sender is told of it.
      const key = partition === undefined ? randomBytes(32).toString('base64url') : partitionStoreKey(salt, partitionOnRoute(route, partition))
      const party = hints?.party ?? partyOf(name)
      mountSignal?.throwIfAborted()

      // A mount somebody waits on may go on while the source says what it is doing (`moving-call.ts`): a call is then given the longest one takes, and silence still ends it at `mountMs`.
      const moves = currentMount() !== undefined && hints?.report !== undefined
      const mount = async (signal: AbortSignal | undefined, lines?: StepReport, longestMs?: number): Promise<unknown> => await ask({ fn: 'mount', recordType: source.record, value, partition: key }, party, key, mountMs, signal, lines, pageOriginOf(partition), partition === undefined, longestMs)
      const mounted = mountedOf(await askedWhileArriving({
        call: async (lines) => await mount(mountSignal, lines, moves ? MAX_GATHER_MS : undefined),
        callMs: moves ? MAX_GATHER_MS : mountMs,
        signal: mountSignal,
        report: hints?.report
      }))
      // A record of these types names its content by hash, which fixes the identity: a hop the source says it followed would only let it choose, and is dropped.
      const pointers: PointerStep[] = [firstStep(name, named)]

      /** What the source says of its checks, lowered only: the host's own checks are the floor it never raises. */
      let account = mounted.account
      let reporting: Promise<void> | undefined
      // The id the calls name: a new one when the mount is made again, which holds only while the source says the same content of it.
      let held = mounted.mountId
      let remaking: Promise<void> | undefined
      const remake = async (gone: string, signal: AbortSignal | undefined): Promise<void> => {
        if (held !== gone) return
        remaking ??= (async () => {
          const again = mountedOf(await mount(signal))
          if (again.identity !== mounted.identity) throw unavailable(`${source.name} reads other content than it did`)
          held = again.mountId
        })().finally(() => { remaking = undefined })
        await remaking
      }
      const refresh = (): void => {
        reporting ??= (async () => {
          try {
            account = accountOf(await ask({ fn: 'report', mountId: held }, party, key, REPORT_DEADLINE_MS, undefined))
          } catch {
            // A source that cannot be asked has said nothing new.
          } finally {
            reporting = undefined
          }
        })()
      }

      const kept = new Map<string, Chunk>()
      let forget: ReturnType<typeof setTimeout> | undefined
      const remember = (id: string, chunk: Chunk): void => {
        if (kept.size >= KEPT_CHUNKS) kept.delete(kept.keys().next().value as string)
        kept.set(id, chunk)
        clearTimeout(forget)
        forget = setTimeout(() => { kept.clear() }, KEPT_MS)
        forget.unref()
      }

      const read = async (path: string, offset: number, length: number, signal: AbortSignal | undefined, report?: StepReport): Promise<Chunk> => {
        const id = `${path}\n${String(offset)}\n${String(length)}`
        const before = kept.get(id)
        if (before !== undefined) return before
        const asked = async (): Promise<unknown> => await ask({ fn: 'read', mountId: held, path, offset, length }, party, key, callDeadlineMs(pace, READ_DEADLINE_MS), signal, report)
        const used = held
        const answer = await asked().catch(async (error: unknown) => {
          if (!(error instanceof MountEnded)) throw error
          await remake(used, signal).catch(() => { signal?.throwIfAborted(); throw error.refusal })
          return await asked().catch((again: unknown) => { throw again instanceof MountEnded ? again.refusal : again })
        })
        const chunk = chunkOf(answer, { offset, length })
        if (chunk.found) remember(id, chunk)
        return chunk
      }

      const declared = await declaredLeaves(records, async (path, offset, length, signal) => await read(path, offset, length, signal, hints?.report), mountSignal)
      const hostFailed: { resource?: string } = {}
      const hostRefusals: Refusal[] = []

      /** The file whose leaf `declared` holds: the path it is served under and its canonical path. */
      const leafPath = (path: string): { asked: string, canonical: string } | undefined => {
        const wanted = path.endsWith('/') ? [`${path}${INDEX}`] : hasExtension(path) ? [path] : [path, `${path}/${INDEX}`]
        for (const asked of wanted) {
          const canonical = canonicalAssetPath(`https://site.invalid${asked}`)
          if (canonical !== null && declared?.leaves.has(canonical) === true) return { asked, canonical }
        }
        return undefined
      }

      /** A file read to its end and checked against its leaf, held in memory: only a file that survives is served. */
      const readChecked = async (found: { asked: string, canonical: string }, signal: AbortSignal | undefined, report: StepReport | undefined): Promise<{ file: Chunk, bytes: Uint8Array, release: () => void }> => {
        const first = await read(found.asked, 0, MAX_GATHER_READ_BYTES, signal, report)
        // The tree names this file, so a source that says it has none holds it back: no absence anything vouched for, and never a not-found a page's 404 could be called checked on.
        if (!first.found) throw unavailable(`${found.asked} is in the site's hash tree and the source does not give it`)
        const sameFile = (served: string): boolean => canonicalAssetPath(`https://site.invalid${served}`) === found.canonical
        if (!sameFile(first.servedPath)) throw fault(`${first.servedPath} was served for ${found.asked}, and is not the file the site's hash tree names for it`)
        if (first.size > wholeMax) throw unavailable(`${first.servedPath} is larger than the ${String(wholeMax)} bytes a file is held to when its hash is checked`)
        const held = 2 * first.size
        if (!await budget.reserveWithin(partition, held, BUDGET_WAIT_MS)) throw unavailable(`${first.servedPath}: the verifier is holding too many files right now`)
        let holding = true
        const release = (): void => {
          if (!holding) return
          holding = false
          budget.release(partition, held)
        }
        try {
          const bytes = new Uint8Array(first.size)
          bytes.set(first.bytes, 0)
          let have = first.bytes.length
          while (have < first.size) {
            const next = await read(first.servedPath, have, Math.min(MAX_GATHER_READ_BYTES, first.size - have), signal, report)
            if (!next.found || next.servedPath !== first.servedPath || next.size !== first.size || next.bytes.length === 0) throw fault(`${first.servedPath} changed, or stopped, while it was read`)
            bytes.set(next.bytes, have)
            have += next.bytes.length
          }
          if (await leafOf(found.canonical, bytes.length, [bytes]) !== declared?.leaves.get(found.canonical)) {
            hostFailed.resource ??= first.servedPath
            hostRefusals.push({ source: source.row, resource: first.servedPath })
            throw fault(`${first.servedPath} is not the file the site's hash tree names`)
          }
          return { file: first, bytes, release: () => { release() } }
        } catch (error) {
          release()
          throw error
        }
      }

      const openChecked = async (path: string, range: GatherRange | undefined, signal: AbortSignal | undefined, report: StepReport | undefined): Promise<GatheredFile> => {
        if (path === DDOC_PATH && declared !== undefined) {
          const part = range === undefined ? declared.bytes : declared.bytes.subarray(Math.min(range.start, declared.bytes.length), Math.min(range.end + 1, declared.bytes.length))
          return { servedPath: DDOC_PATH, size: declared.bytes.length, contentType: 'application/json', body: (async function * () { if (part.length > 0) yield part })() }
        }
        const found = leafPath(path)
        if (found === undefined) throw new ResolutionError('not-found', clipMessage(`${path} is not in the site's hash tree`))
        const { file, bytes, release } = await readChecked(found, signal, report)
        const part = range === undefined ? bytes : bytes.subarray(Math.min(range.start, bytes.length), Math.min(range.end + 1, bytes.length))
        const typed = hasExtension(found.asked) ? {} : { contentType: inertContentType(file.contentType ?? null) }
        return { servedPath: found.asked, size: bytes.length, ...typed, body: heldBody(part, release) }
      }

      const openUnchecked = async (path: string, range: GatherRange | undefined, signal: AbortSignal | undefined, report: StepReport | undefined): Promise<GatheredFile> => {
        const requested = path.endsWith('/') ? `${path}${INDEX}` : path
        if (path.length > MAX_GATHER_PATH || canonicalAssetPath(`https://site.invalid${requested}`) === null) throw new ResolutionError('not-found', clipMessage(`${path} is not a path this site can hold`))
        const start = range?.start ?? 0
        const wanted = range === undefined ? MAX_GATHER_READ_BYTES : Math.max(1, Math.min(MAX_GATHER_READ_BYTES, range.end - range.start + 1))
        const first = await read(path, start, wanted, signal, report)
        if (!first.found) throw new ResolutionError('not-found', clipMessage(`${path} is not on the source`))
        if (first.bytes.length === 0 && start < first.size) throw fault(`${first.servedPath} was read from ${String(start)} and no byte came`)
        const end = Math.min(range?.end ?? first.size - 1, first.size - 1)
        const typed = hasExtension(first.servedPath) ? {} : { contentType: servedContentType(first.contentType ?? null) }
        return { servedPath: first.servedPath, size: first.size, ...typed, body: streamed(first, start, end, signal, report) }
      }

      /** The bytes from `start` to `end` inclusive, each chunk read as the one before it is taken, so the source is never waited on for the chunk the page is about to need. */
      const streamed = (first: Chunk, start: number, end: number, openSignal: AbortSignal | undefined, report: StepReport | undefined): AsyncIterable<Uint8Array> => (async function * () {
        if (end < start || first.bytes.length === 0) return
        const stop = new AbortController()
        const signal = openSignal === undefined ? stop.signal : AbortSignal.any([openSignal, stop.signal])
        const after = (offset: number): Promise<Chunk> | undefined => {
          if (offset > end) return undefined
          const ahead = read(first.servedPath, offset, Math.min(MAX_GATHER_READ_BYTES, end - offset + 1), signal, report)
          ahead.catch(() => undefined)
          return ahead
        }
        try {
          let chunk = first
          let offset = start
          for (;;) {
            const following = after(offset + chunk.bytes.length)
            yield chunk.bytes
            offset += chunk.bytes.length
            if (following === undefined) break
            const next = await following
            if (!next.found || next.servedPath !== first.servedPath || next.size !== first.size || next.bytes.length === 0) throw fault(`${first.servedPath} changed, or stopped, while it was read`)
            chunk = next
          }
        } finally {
          stop.abort()
          refresh()
        }
      })()

      const root = mounted.identity === undefined ? undefined : { identity: mounted.identity }
      return {
        gatherer: source.row,
        root,
        pointers,
        async open (path, range, openSignal, report) {
          const signal = openSignal ?? mountSignal
          return declared === undefined ? await openUnchecked(path, range, signal, report) : await openChecked(path, range, signal, report)
        },
        ddoc (): DdocReport {
          const floor: 'met' | 'unchecked' = declared === undefined ? 'unchecked' : 'met'
          const refusals: Refusal[] = [...hostRefusals, ...account.refusals.map((resource) => ({ source: source.row, resource }))].slice(0, MAX_GATHER_REFUSALS)
          const failed = hostFailed.resource ?? (account.status === 'failed' ? account.resource ?? '(a file)' : undefined)
          if (failed !== undefined) return { status: 'failed', resource: failed, refusals }
          return { status: floor, refusals }
        }
      }
    }
  }
}

/** The bytes of a file held in memory until the request that was given them has taken them, and then handed back to the budget. */
function heldBody (part: Uint8Array, release: () => void): AsyncIterable<Uint8Array> {
  const timer = setTimeout(release, 1000)
  timer.unref()
  return (async function * () {
    try {
      if (part.length > 0) yield part
    } finally {
      clearTimeout(timer)
      release()
    }
  })()
}

/** The tree a name's DDOC record anchors, when the source publishes one: the file a leaf is held against, checked to be the tree the record names. None when the name has no such record; a source that publishes none for a record that names one is at fault. */
async function declaredLeaves (records: readonly NameRecord[], read: (path: string, offset: number, length: number, signal: AbortSignal | undefined) => Promise<Chunk>, signal: AbortSignal | undefined): Promise<{ leaves: Map<string, string>, bytes: Uint8Array } | undefined> {
  const anchor = records.find((candidate) => candidate.pointer.kind === 'ddoc-root')
  if (anchor === undefined || anchor.pointer.kind !== 'ddoc-root') return undefined
  const { bundleHash } = anchor.pointer
  const first = await read(DDOC_PATH, 0, MAX_GATHER_READ_BYTES, signal)
  if (!first.found) throw fault('the source does not publish the hash tree its record names')
  if (first.size > MAX_DDOC_BYTES) throw fault(`${DDOC_PATH} is longer than a hash tree is`)
  const bytes = new Uint8Array(first.size)
  bytes.set(first.bytes, 0)
  let have = first.bytes.length
  while (have < first.size) {
    const next = await read(DDOC_PATH, have, Math.min(MAX_GATHER_READ_BYTES, first.size - have), signal)
    if (!next.found || next.size !== first.size || next.bytes.length === 0) throw fault(`${DDOC_PATH} changed, or stopped, while it was read`)
    bytes.set(next.bytes, have)
    have += next.bytes.length
  }
  let raw: unknown
  try {
    raw = JSON.parse(new TextDecoder().decode(bytes))
  } catch {
    raw = undefined
  }
  const declaration = parseDdocDeclaration(raw)
  if (declaration === undefined) throw fault(`${DDOC_PATH} is not a readable hash tree`)
  let tree: string | undefined
  try {
    tree = (await bundleTreeFromLeaves(declaration.leaves.map((leaf) => ({ ...leaf, byteLength: 0 })))).root
  } catch {
    tree = undefined
  }
  if (declaration.bundleHash !== bundleHash || tree !== bundleHash) throw fault(`the source publishes a hash tree that is not the one the record names (${bundleHash})`)
  return { leaves: new Map(declaration.leaves.map((leaf) => [leaf.path, leaf.leaf])), bytes }
}

/** The gatherer of a row in a tunnel's set whose profile may not use it: it claims the records it would load, to say why it does not. */
function refusedSource (source: GatherSource, why: string): DataGatherer {
  return {
    id: source.row,
    supports: (records) => records.some((candidate) => recordTypeOf(candidate) === source.record && gatherValueOf(source.record, candidate.pointer) !== undefined),
    mount: async () => { throw unavailable(why) }
  }
}

/** The sources the host may build a row from: shaped as `GatherSource` says, on a built-in row's id never, each row once, at most `MAX_ENDPOINT_SOURCES`, the name cut to what a row shows. */
export function acceptedGatherSources (sources: readonly GatherSource[] | undefined, taken: ReadonlySet<string> = new Set()): GatherSource[] {
  const accepted: GatherSource[] = []
  const seen = new Set(taken)
  for (const entry of sources ?? []) {
    if (accepted.length >= MAX_ENDPOINT_SOURCES) break
    if (typeof entry !== 'object' || entry === null) continue
    const { row, record, name } = entry
    if (!isRowId(row) || (BUILTIN_ROW_IDS as readonly string[]).includes(row) || seen.has(row)) continue
    if (!(PAGE_SOURCE_RECORD_TYPES as readonly unknown[]).includes(record)) continue
    seen.add(row)
    accepted.push({ row, record, name: typeof name === 'string' && name.trim() !== '' ? name.trim().slice(0, MAX_ENDPOINT_SOURCE_NAME) : row })
  }
  return accepted
}

/**
 * The rows of the sources that run as pages. `refusal`, set for a tunnel's set unless the whole browser is on that tunnel, makes every row refuse with those words: the source
 * leaves by the browser's own route, and a tunnelled website's record and paths must not reach it there.
 */
export function gatherRows (config: Pick<HostConfig, 'gather' | 'endpointSources'>, asker: GatherAsker, budget: ByteBudget, refusal?: string, route: FetchRoute = 'direct', pace?: RoutePace): LoadSource[] {
  const { gather } = config
  if (gather === undefined) return []
  const taken = new Set((config.endpointSources ?? []).map((endpoint) => endpoint.row))
  return acceptedGatherSources(gather.sources, taken).map((source) => ({
    row: source.row,
    installed: { type: source.record as RecordType, name: source.name },
    gatherer: refusal === undefined ? createIntegrationSource({ source, asker, salt: gather.partitionSalt, budget, route, ...(pace === undefined ? {} : { pace }) }) : refusedSource(source, refusal)
  }))
}
