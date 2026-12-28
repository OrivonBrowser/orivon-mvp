// A mount of a claimed scheme's row as a `MountedSite`: the pages of `<name>.<scheme>.orivon` are read from the row one 1 MiB chunk at a time, so the
// server path that serves a content-addressed site (the cache, the page steps, the ranges, the buffer budget) serves it too. Everything the row answers is checked
// first (`protocol-answer.ts`); the bytes themselves stay the row's word. Rationale: README.md's Design notes.

import { ResolutionError } from '../../resolution/records.js'
import type { EntryStat, FolderEntries } from '../../resolution/folder.js'
import type { DdocReport, GatheredFile, GatherRange, MountedSite, Refusal } from '../../resolution/providers.js'
import type { StepReport } from '../../resolution/progress.js'
import type { SlotClaim } from '../../resolution/slots.js'
import { MAX_PROTOCOL_QUERY, PROTOCOL_PATH, PROTOCOL_QUERY, clipMessage } from '../protocol.js'
import type { ProtocolForm } from '../protocol.js'
import type { BufferBudget } from './buffer-budget.js'
import { MAX_READ_BYTES, MAX_UNSIZED_BYTES, headOf, readOf, sameHead } from './protocol-answer.js'
import type { AnswerHead, EntryAnswer, ReadAnswer } from './protocol-answer.js'
import { SharedRead } from './shared-read.js'

/** The chunks one mount keeps for the request that follows the one that read them (a size query, then a range), and for how long. */
const KEPT_CHUNKS = 4
const KEPT_MS = 10_000
/** How long an answer read whole waits for room in the budget. */
const BUDGET_WAIT_MS = 10_000
/** The most paths one mount lists as refused: the report goes to the page's evidence, which is bounded. */
const MAX_REFUSED = 16

const unavailable = (message: string): ResolutionError => new ResolutionError('unavailable', clipMessage(message))
const fault = (message: string): ResolutionError => new ResolutionError('unverifiable', clipMessage(message), true)

/** A status that says to ask again later. */
const isTemporary = (status: number): boolean => status === 429 || (status >= 500 && status <= 504)

/** The later reads of one answer say what its first did; one that turned into a temporary error is a source that could not be reached, not one that lied. */
function sameAnswer (first: AnswerHead, next: AnswerHead): void {
  if (next.status !== first.status && isTemporary(next.status)) throw unavailable(`it answered ${String(next.status)} while the answer was read`)
  sameHead(first, next)
}

/** A map whose entries each last `KEPT_MS` from when they were set, however often others are read. */
function expiring<V> (): { get: (key: string) => V | undefined, set: (key: string, value: V) => void } {
  const held = new Map<string, { readonly value: V, readonly until: number }>()
  return {
    get (key) {
      const entry = held.get(key)
      return entry === undefined || entry.until <= Date.now() ? undefined : entry.value
    },
    set (key, value) {
      // Set in time order, so what has run out is at the front.
      for (const [other, entry] of held) {
        if (entry.until > Date.now()) break
        held.delete(other)
      }
      held.delete(key)
      held.set(key, { value, until: Date.now() + KEPT_MS })
    }
  }
}

/** The part of `BufferBudget` a site needs: room taken at once for what it keeps, taken with a wait for an answer held whole, and given back. */
export type SiteBudget = Pick<BufferBudget, 'reserve' | 'reserveWithin' | 'release'>

/** What a read a page waits on waits for its turn as. */
const IN_FRONT: SlotClaim = { behind: false }

/** One `read` of the row, as the host asks it. */
export interface ProtocolRead {
  readonly path: string
  /** Without the `?`. */
  readonly query: string
  readonly offset: number
  readonly length: number
  /** Asks what the path is, or the entries of the folder at it, in place of bytes. */
  readonly form?: ProtocolForm
}

export interface ProtocolSiteDeps {
  /** The row's answer to one read, as main handed it back and unchecked. Throws a `ResolutionError` for a call that failed. `claim`: what the read waits for its turn as, read when a turn frees, so a read only being kept for later gives way to one a page waits on. */
  readonly read: (call: ProtocolRead, signal: AbortSignal | undefined, report: StepReport | undefined, claim: SlotClaim) => Promise<unknown>
  /** An address of a scheme the browser serves as the URL it is served at, or undefined when it is none. */
  readonly served: (address: string) => string | undefined
  /** What an answer held whole and the chunks kept for the next request are held against, by the partition that mounted the site. */
  readonly budget: SiteBudget
  readonly partition: string | undefined
  /** The row's handle: what the site reports as the gatherer that mounted it. */
  readonly row: string
  /** Aborts every read when the mount is abandoned. */
  readonly signal?: AbortSignal
}

interface Chunk {
  readonly answer: ReadAnswer
  readonly head: AnswerHead
}

/** A chunk kept for the next request, with the bytes it was charged to the budget. */
interface Kept {
  readonly chunk: Chunk
  readonly charged: number
}

/** The bytes of an answer held in memory until the request that was given them has taken them, and then handed back to the budget. */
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

/** `identity` is what the row says the mount reads; `mountId` is the handle every read names; `version` is the state of it the row says the mount reads, when it says one. */
export function createProtocolSite (mount: { readonly mountId: string, readonly identity: string | undefined, readonly version?: string | undefined }, deps: ProtocolSiteDeps): MountedSite {
  const kept = new Map<string, Kept>()
  /** A read of the row said it holds a newer version than the one mounted: from then on the site says so, so the next page load the person starts mounts again. */
  let newer = false
  /** The reads of the row under way, by the chunk each is for: a second ask for a chunk being read waits on that read instead of making its own. */
  const reading = new Map<string, SharedRead<Chunk>>()
  /** What a good answer's first read said, for `KEPT_MS`: another open of it, such as a range, must say the same. */
  const heads = expiring<AnswerHead>()
  /** The size an answer with none turned out to have, held to the same rule. */
  const totals = expiring<number>()
  let forget: ReturnType<typeof setTimeout> | undefined
  /** Takes `id` out of what is kept and gives back what it was charged. */
  const drop = (id: string): void => {
    const held = kept.get(id)
    if (held === undefined) return
    kept.delete(id)
    deps.budget.release(deps.partition, held.charged)
  }
  /** The paths the browser refused as `unverifiable`, in the order it refused them: bytes that fail their check, or an answer that breaks the contract, and nothing of them was served. */
  const refused: string[] = []
  /** Notes `path` when `error` is a refusal as `unverifiable`; any other failure (a path that is not there, a row that could not be reached, a stopped read) says nothing of the page's files. */
  const noted = (path: string, error: unknown): void => {
    if (error instanceof ResolutionError && error.failure === 'unverifiable' && !refused.includes(path) && refused.length < MAX_REFUSED) refused.push(path)
  }
  /** `run`, with a refusal as `unverifiable` noted against `path`. */
  const seen = async <T>(path: string, run: () => Promise<T>): Promise<T> => {
    try {
      return await run()
    } catch (error) {
      noted(path, error)
      throw error
    }
  }
  const remember = (): void => {
    clearTimeout(forget)
    forget = setTimeout(() => { for (const id of [...kept.keys()]) drop(id) }, KEPT_MS)
    forget.unref()
  }

  /** The one read of the chunk `id` of `answered`: the row's answer, held to the contract, remembered while the budget has room. */
  const fetched = async (id: string, answered: string, call: ProtocolRead, signal: AbortSignal, report: StepReport | undefined, claim: SlotClaim): Promise<Chunk> => {
    const answer = readOf(await deps.read(call, signal, report, claim), call)
    if (answer.newer) newer = true
    const head = headOf(answer, deps.served)
    // Only a good answer is held to: an error page is the source's word of one moment, and a later good answer is not tampering.
    if (head.status === 200) {
      const first = heads.get(answered)
      if (first === undefined) heads.set(answered, head)
      else sameHead(first, head)
    }
    const chunk = { answer, head }
    // A chunk the budget has no room for is not kept: the next request asks the row again.
    if (!isTemporary(head.status) && deps.budget.reserve(deps.partition, answer.bytes.length)) {
      // Two reads of one chunk that overlapped: the one that finished last is the one kept.
      drop(id)
      if (kept.size >= KEPT_CHUNKS) drop(kept.keys().next().value as string)
      kept.set(id, { chunk, charged: answer.bytes.length })
      remember()
    }
    return chunk
  }

  /** The chunk `call` asks for, from what is kept, or from the read of it already under way, or from a read of its own. Asking again for a chunk being read costs the row nothing. */
  const chunkAt = async (call: ProtocolRead, signal: AbortSignal | undefined, report: StepReport | undefined, behind: boolean): Promise<Chunk> => {
    const answered = `${call.path}?${call.query}`
    const id = `${answered}\n${String(call.offset)}\n${String(call.length)}`
    const held = kept.get(id)
    if (held !== undefined) return held.chunk
    signal?.throwIfAborted()
    let read = reading.get(id)
    if (read === undefined || read.cancelled) {
      const made: SharedRead<Chunk> = new SharedRead<Chunk>(
        async (stop, said, claim) => await fetched(id, answered, call, stop, said, claim),
        () => { if (reading.get(id) === made) reading.delete(id) }
      )
      reading.set(id, made)
      read = made
    }
    return await read.join(signal, report, behind)
  }

  /** The whole of an answer that gave no size: read to its end, held in the budget, and from then on a sized file. */
  const heldWhole = async (path: string, query: string, signal: AbortSignal | undefined, report: StepReport | undefined, behind: boolean): Promise<{ head: AnswerHead, bytes: Uint8Array, release: () => void }> => {
    const parts: Uint8Array[] = []
    let total = 0
    let reserved = 0
    let holding = true
    const release = (): void => {
      if (!holding) return
      holding = false
      deps.budget.release(deps.partition, reserved)
    }
    try {
      let head: AnswerHead | undefined
      for (;;) {
        const { answer, head: said } = await chunkAt({ path, query, offset: total, length: MAX_READ_BYTES }, signal, report, behind)
        head ??= said
        sameAnswer(head, said)
        if (total + answer.bytes.length > MAX_UNSIZED_BYTES) throw fault(`it gave an answer with no size that is longer than the ${String(MAX_UNSIZED_BYTES)} bytes held whole`)
        if (answer.bytes.length > 0) {
          if (!await deps.budget.reserveWithin(deps.partition, answer.bytes.length, BUDGET_WAIT_MS)) throw unavailable(`${path}: the verifier is holding too many files right now`)
          reserved += answer.bytes.length
          parts.push(answer.bytes)
          total += answer.bytes.length
        }
        if (answer.end) break
        if (answer.bytes.length === 0) throw fault(`${path} was read from ${String(total)} and no byte came`)
      }
      const bytes = new Uint8Array(total)
      let at = 0
      for (const part of parts) { bytes.set(part, at); at += part.length }
      const answered = `${path}?${query}`
      const earlier = totals.get(answered)
      if (earlier !== undefined && earlier !== total) throw fault('the size changed while the answer was read')
      totals.set(answered, total)
      return { head: head as AnswerHead, bytes, release }
    } catch (error) {
      release()
      throw error
    }
  }

  /** The bytes from `start` to `end` inclusive, each chunk read as the one before it is taken, so the row is never waited on for the chunk the page is about to need. */
  const streamed = (first: Chunk, path: string, query: string, start: number, end: number, openSignal: AbortSignal | undefined, report: StepReport | undefined, behind: boolean): AsyncIterable<Uint8Array> => (async function * () {
    if (end < start || first.answer.bytes.length === 0) return
    const stop = new AbortController()
    const signal = openSignal === undefined ? stop.signal : AbortSignal.any([openSignal, stop.signal])
    const after = (offset: number): Promise<Chunk> | undefined => {
      if (offset > end) return undefined
      const ahead = chunkAt({ path, query, offset, length: Math.min(MAX_READ_BYTES, end - offset + 1) }, signal, report, behind)
      ahead.catch(() => undefined)
      return ahead
    }
    try {
      let chunk = first
      let offset = start
      for (;;) {
        const following = after(offset + chunk.answer.bytes.length)
        yield chunk.answer.bytes
        offset += chunk.answer.bytes.length
        if (following === undefined) break
        chunk = await following
        sameAnswer(first.head, chunk.head)
        if (chunk.answer.bytes.length === 0) throw fault(`${path} stopped while it was read`)
      }
    } catch (error) {
      noted(path, error)
      throw error
    } finally {
      stop.abort()
    }
  })()

  const sizedFile = (path: string, head: AnswerHead, size: number, body: AsyncIterable<Uint8Array>, listing: boolean): GatheredFile =>
    ({ servedPath: path, size, ...(head.contentType === undefined ? {} : { contentType: head.contentType }), ...(listing ? { listing: true as const } : {}), status: head.status, headers: head.headers, body })

  /** What the row says `path` is, asked with `form` and no bytes: the row's answer, held to the contract's shape. A path that names nothing is `not-found`; a row that answers no entry cannot say. */
  const entryAt = async (path: string, form: ProtocolForm, signal: AbortSignal | undefined): Promise<EntryAnswer> => {
    if (!PROTOCOL_PATH.test(path)) throw new ResolutionError('not-found', clipMessage(`${path} is not a path this site can hold`))
    const call = { path, query: '', offset: 0, length: 0, form }
    const answer = readOf(await deps.read(call, signal ?? deps.signal, undefined, IN_FRONT), call)
    if (answer.newer) newer = true
    if (answer.status === 404 || answer.status === 410) throw new ResolutionError('not-found', clipMessage(`${path} is not in this content`))
    if (answer.status !== 200) throw unavailable(`it answered ${String(answer.status)} to what ${path} is`)
    if (answer.entry === undefined) throw new ResolutionError('unsupported', clipMessage('this source cannot say what a path is, or list a folder'))
    return answer.entry
  }

  /** One open of a file, as `open` answers it. */
  const opened = async (path: string, range: GatherRange | undefined, openSignal: AbortSignal | undefined, report: StepReport | undefined, query: string, behind: boolean): Promise<GatheredFile> => {
    const signal = openSignal ?? deps.signal
    if (!PROTOCOL_PATH.test(path)) throw new ResolutionError('not-found', clipMessage(`${path} is not a path this site can hold`))
    if (query.length > MAX_PROTOCOL_QUERY || !PROTOCOL_QUERY.test(query)) throw new ResolutionError('not-found', clipMessage('the query is longer than this site is asked about'))
    const start = range?.start ?? 0
    const wanted = range === undefined ? MAX_READ_BYTES : Math.max(1, Math.min(MAX_READ_BYTES, range.end - range.start + 1))
    const first = await chunkAt({ path, query, offset: start, length: wanted }, signal, report, behind)
    const { head } = first
    // A 404 with no byte and no type says only that the content holds nothing at the path: the browser's own not-found page answers it, as for a path any content lacks.
    // A row's own 404 page, which has bytes or a type, is served whole below.
    if ((head.status === 404 || head.status === 410) && first.answer.end && first.answer.bytes.length === 0 && head.contentType === undefined) {
      throw new ResolutionError('not-found', clipMessage(`${path} is not in this content`))
    }
    if (head.size === null) {
      // The row did not say how long the answer is: it is read to its end from the start, and the range, if any, is cut from what was read.
      const { head: whole, bytes, release } = await heldWhole(path, query, signal, report, behind)
      const from = Math.min(range?.start ?? 0, bytes.length)
      const part = range === undefined ? bytes : bytes.subarray(from, Math.min(range.end + 1, bytes.length))
      return sizedFile(path, whole, bytes.length, heldBody(part, release), first.answer.listing)
    }
    if (first.answer.bytes.length === 0 && start < head.size) throw fault(`${path} was read from ${String(start)} and no byte came`)
    const end = Math.min(range?.end ?? head.size - 1, head.size - 1)
    return sizedFile(path, head, head.size, streamed(first, path, query, start, end, signal, report, behind), first.answer.listing)
  }

  return {
    gatherer: deps.row,
    root: mount.identity === undefined ? undefined : { identity: mount.identity },
    pointers: [],
    ...(mount.version === undefined ? {} : { version: mount.version }),
    hasNewer: () => newer,
    async open (path: string, range?: GatherRange, openSignal?: AbortSignal, report?: StepReport, query = '', behind = false): Promise<GatheredFile> {
      return await seen(path, async () => await opened(path, range, openSignal, report, query, behind))
    },
    async folder (path: string, signal?: AbortSignal): Promise<FolderEntries> {
      return await seen(path, async () => {
        const entry = await entryAt(path, 'list', signal)
        if (entry.kind === 'file') return { kind: 'file' as const, entries: [], more: false }
        if (entry.entries === undefined) throw fault('it listed a folder without its entries')
        return { kind: 'folder' as const, entries: entry.entries, more: entry.more === true }
      })
    },
    async stat (path: string, signal?: AbortSignal): Promise<EntryStat> {
      return await seen(path, async () => {
        const entry = await entryAt(path, 'stat', signal)
        if (entry.size === undefined) throw fault('it said what a path is without its size')
        return { kind: entry.kind === 'folder' ? 'directory' as const : 'file' as const, size: entry.size }
      })
    },
    ddoc: (): DdocReport => {
      const [first] = refused
      return first === undefined ? { status: 'unchecked', refusals: [] } : { status: 'failed', resource: first, refusals: refused.map((resource): Refusal => ({ source: deps.row, resource })) }
    }
  }
}
