// A mount of a claimed scheme's row as a `MountedSite`: the pages of `<name>.<scheme>.orivon` are read from the row one 1 MiB chunk at a time, so the
// server path that serves an IPFS site (the cache, the page steps, the ranges, the buffer budget) serves it too. Everything the row answers is checked
// first (`protocol-answer.ts`); the bytes themselves stay the row's word. Rationale: README.md's Design notes.

import { ResolutionError } from '../../resolution/records.js'
import type { GatheredFile, GatherRange, MountedSite } from '../../resolution/providers.js'
import type { StepReport } from '../../resolution/progress.js'
import { MAX_PROTOCOL_QUERY, PROTOCOL_PATH, PROTOCOL_QUERY, clipMessage } from '../protocol.js'
import type { BufferBudget } from './buffer-budget.js'
import { MAX_READ_BYTES, MAX_UNSIZED_BYTES, headOf, readOf, sameHead } from './protocol-answer.js'
import type { AnswerHead, ReadAnswer } from './protocol-answer.js'

/** The chunks one mount keeps for the request that follows the one that read them (a size query, then a range), and for how long. */
const KEPT_CHUNKS = 4
const KEPT_MS = 10_000
/** How long an answer read whole waits for room in the budget. */
const BUDGET_WAIT_MS = 10_000

const unavailable = (message: string): ResolutionError => new ResolutionError('unavailable', clipMessage(message))
const fault = (message: string): ResolutionError => new ResolutionError('unverifiable', clipMessage(message), true)

/** The part of `BufferBudget` a site needs: room taken at once for what it keeps, taken with a wait for an answer held whole, and given back. */
export type SiteBudget = Pick<BufferBudget, 'reserve' | 'reserveWithin' | 'release'>

/** One `read` of the row, as the host asks it. */
export interface ProtocolRead {
  readonly path: string
  /** Without the `?`. */
  readonly query: string
  readonly offset: number
  readonly length: number
}

export interface ProtocolSiteDeps {
  /** The row's answer to one read, as main handed it back and unchecked. Throws a `ResolutionError` for a call that failed. */
  readonly read: (call: ProtocolRead, signal: AbortSignal | undefined, report: StepReport | undefined) => Promise<unknown>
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

/** `identity` is what the row says the mount reads; `mountId` is the handle every read names. */
export function createProtocolSite (mount: { readonly mountId: string, readonly identity: string | undefined }, deps: ProtocolSiteDeps): MountedSite {
  const kept = new Map<string, Kept>()
  /** What the first read of an answer said, until `KEPT_MS` after the last one: the later reads of it must say the same. */
  const heads = new Map<string, AnswerHead>()
  /** The size an answer with none turned out to have, held to the same rule. */
  const totals = new Map<string, number>()
  let forget: ReturnType<typeof setTimeout> | undefined
  /** Takes `id` out of what is kept and gives back what it was charged. */
  const drop = (id: string): void => {
    const held = kept.get(id)
    if (held === undefined) return
    kept.delete(id)
    deps.budget.release(deps.partition, held.charged)
  }
  const remember = (): void => {
    clearTimeout(forget)
    forget = setTimeout(() => { for (const id of [...kept.keys()]) drop(id); heads.clear(); totals.clear() }, KEPT_MS)
    forget.unref()
  }

  const chunkAt = async (call: ProtocolRead, signal: AbortSignal | undefined, report: StepReport | undefined): Promise<Chunk> => {
    const answered = `${call.path}?${call.query}`
    const id = `${answered}\n${String(call.offset)}\n${String(call.length)}`
    const held = kept.get(id)
    if (held !== undefined) return held.chunk
    const answer = readOf(await deps.read(call, signal, report), call)
    const head = headOf(answer, deps.served)
    const first = heads.get(answered)
    if (first === undefined) heads.set(answered, head)
    else sameHead(first, head)
    const chunk = { answer, head }
    // A chunk the budget has no room for is not kept: the next request asks the row again.
    if (deps.budget.reserve(deps.partition, answer.bytes.length)) {
      // Two reads of one chunk that overlapped: the one that finished last is the one kept.
      drop(id)
      if (kept.size >= KEPT_CHUNKS) drop(kept.keys().next().value as string)
      kept.set(id, { chunk, charged: answer.bytes.length })
      remember()
    }
    return chunk
  }

  /** The whole of an answer that gave no size: read to its end, held in the budget, and from then on a sized file. */
  const heldWhole = async (path: string, query: string, signal: AbortSignal | undefined, report: StepReport | undefined): Promise<{ head: AnswerHead, bytes: Uint8Array, release: () => void }> => {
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
        const { answer, head: said } = await chunkAt({ path, query, offset: total, length: MAX_READ_BYTES }, signal, report)
        head ??= said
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
  const streamed = (first: Chunk, path: string, query: string, start: number, end: number, openSignal: AbortSignal | undefined, report: StepReport | undefined): AsyncIterable<Uint8Array> => (async function * () {
    if (end < start || first.answer.bytes.length === 0) return
    const stop = new AbortController()
    const signal = openSignal === undefined ? stop.signal : AbortSignal.any([openSignal, stop.signal])
    const after = (offset: number): Promise<Chunk> | undefined => {
      if (offset > end) return undefined
      const ahead = chunkAt({ path, query, offset, length: Math.min(MAX_READ_BYTES, end - offset + 1) }, signal, report)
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
        if (chunk.answer.bytes.length === 0) throw fault(`${path} stopped while it was read`)
      }
    } finally {
      stop.abort()
    }
  })()

  const sizedFile = (path: string, head: AnswerHead, size: number, body: AsyncIterable<Uint8Array>): GatheredFile =>
    ({ servedPath: path, size, ...(head.contentType === undefined ? {} : { contentType: head.contentType }), status: head.status, headers: head.headers, body })

  return {
    gatherer: deps.row,
    root: mount.identity === undefined ? undefined : { identity: mount.identity },
    pointers: [],
    async open (path: string, range?: GatherRange, openSignal?: AbortSignal, report?: StepReport, query = ''): Promise<GatheredFile> {
      const signal = openSignal ?? deps.signal
      if (!PROTOCOL_PATH.test(path)) throw new ResolutionError('not-found', clipMessage(`${path} is not a path this site can hold`))
      if (query.length > MAX_PROTOCOL_QUERY || !PROTOCOL_QUERY.test(query)) throw new ResolutionError('not-found', clipMessage('the query is longer than this site is asked about'))
      const start = range?.start ?? 0
      const wanted = range === undefined ? MAX_READ_BYTES : Math.max(1, Math.min(MAX_READ_BYTES, range.end - range.start + 1))
      const first = await chunkAt({ path, query, offset: start, length: wanted }, signal, report)
      const { head } = first
      if (head.size === null) {
        // The row did not say how long the answer is: it is read to its end from the start, and the range, if any, is cut from what was read.
        const { head: whole, bytes, release } = await heldWhole(path, query, signal, report)
        const from = Math.min(range?.start ?? 0, bytes.length)
        const part = range === undefined ? bytes : bytes.subarray(from, Math.min(range.end + 1, bytes.length))
        return sizedFile(path, whole, bytes.length, heldBody(part, release))
      }
      if (first.answer.bytes.length === 0 && start < head.size) throw fault(`${path} was read from ${String(start)} and no byte came`)
      const end = Math.min(range?.end ?? head.size - 1, head.size - 1)
      return sizedFile(path, head, head.size, streamed(first, path, query, start, end, signal, report))
    },
    ddoc: () => ({ status: 'unchecked', refusals: [] })
  }
}
