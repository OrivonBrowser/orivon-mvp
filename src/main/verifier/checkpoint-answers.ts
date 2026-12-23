// What one beacon server's answer says, and how long the others are waited for once enough have answered. The rule that
// weighs the answers is checkpoint-fetch.ts. No `electron` import: the request comes in.

import type { ClockReading } from '../../protocols/verifier-host/light-client/clock.js'
import { BLOCK_ROOT_PATTERN } from '../../protocols/verifier-host/protocol.js'

/** A GET of a beacon server's answer; `heard` is told the server's `Date` and when the request left and the answer came, `arriving` each time more of the answer is in. */
export type BeaconGet = (url: string, heard?: (reading: ClockReading) => void, arriving?: () => void) => Promise<unknown>

/** A server answered, but with a body that is not JSON or is too large to be a header. */
export class MalformedAnswer extends Error {}

/** A server answered 404: it has nothing at that path, which is an answer, unlike a server that cannot be reached. */
export class NotFoundAnswer extends Error {}

/** A server began its answer, and then sent nothing more. */
export class CutShort extends Error {}

/** A server answered 429; `retryAfterMs` is the wait it asked for, when it named one. */
export class RateLimited extends Error {
  constructor (message: string, readonly retryAfterMs?: number) { super(message) }
}

/** The path that names the finalized block: the server vouches for finality in answering it. */
export const FINALIZED_HEADER_PATH = '/eth/v1/beacon/headers/finalized'
/** The header at a slot; a slot with no block has none. Asked in place of `blocks/<slot>/root`, which one server limits to one request every few seconds. */
export const headerPath = (slot: number): string => `/eth/v1/beacon/headers/${String(slot)}`
/** The block root at a slot, the one path a checkpoint server serves. */
export const blockRootPath = (slot: number): string => `/eth/v1/beacon/blocks/${String(slot)}/root`
/** The path the light client fetches its starting point from. */
export const BOOTSTRAP_SEGMENT = '/eth/v1/beacon/light_client/bootstrap/'
export const bootstrapPath = (root: string): string => `${BOOTSTRAP_SEGMENT}${root}`

/** Why a server gave nothing that can be weighed. It neither helps nor blocks. */
export type Silence = 'unreachable' | 'rate-limited' | 'malformed' | 'cut-short'

export interface SilentServer {
  readonly server: string
  readonly problem: Silence
  /** What went wrong, for the log: a time limit, a refused connection, a status. */
  readonly detail: string
}

/** A server that gave nothing to weigh, as a person is told of it. */
export interface ToldSilence {
  readonly name: string
  readonly problem: Silence
}

export interface Header {
  readonly root: string
  readonly slot: number
  /** The server's own `finalized` flag: weighed against the other servers, not judged alone. */
  readonly finalized: boolean | undefined
}

/**
 * The root and slot a header answer names, or why it cannot be used. A server may leave out the flags; it may not
 * set `canonical` or `execution_optimistic` against the answer. Its `finalized` flag is passed on, not judged here:
 * a server has been seen to set it false on the very block it names as finalized.
 */
export function readHeader (body: unknown): Header | 'malformed' | 'not-finalized' {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return 'malformed'
  const { data, finalized, execution_optimistic: optimistic } = body as { data?: unknown, finalized?: unknown, execution_optimistic?: unknown }
  if (typeof data !== 'object' || data === null) return 'malformed'
  const { root, canonical, header } = data as { root?: unknown, canonical?: unknown, header?: { message?: { slot?: unknown } } }
  if (typeof root !== 'string' || !BLOCK_ROOT_PATTERN.test(root)) return 'malformed'
  const rawSlot = header?.message?.slot
  if (typeof rawSlot !== 'string' || !/^\d{1,12}$/.test(rawSlot)) return 'malformed'
  const slot = Number(rawSlot)
  if (!Number.isSafeInteger(slot) || slot <= 0) return 'malformed'
  if (optimistic === true || canonical === false) return 'not-finalized'
  return { root, slot, finalized: typeof finalized === 'boolean' ? finalized : undefined }
}

/** A checkpoint server writes the root without the `0x` prefix and sends no flags. */
export function readBlockRoot (body: unknown): string | 'malformed' | 'not-finalized' {
  const { data, execution_optimistic: optimistic } = (body ?? {}) as { data?: { root?: unknown }, execution_optimistic?: unknown }
  const raw = data?.root
  const root = typeof raw === 'string' && !raw.startsWith('0x') ? `0x${raw}` : raw
  if (typeof root !== 'string' || !BLOCK_ROOT_PATTERN.test(root)) return 'malformed'
  return optimistic === true ? 'not-finalized' : root
}

/** The wait before asking a server again that answered 429 without naming one: the longest spacing one has been seen to want. */
export const RATE_LIMIT_WAIT_MS = 5_000
const RATE_LIMIT_RETRIES = 2

/** `get`, asking again after a 429 while the wait it wants still ends before `until`. */
export function patient (get: BeaconGet, until: () => number): BeaconGet {
  return async (url, heard, arriving) => {
    for (let retry = 0; ; retry++) {
      try {
        return await get(url, heard, arriving)
      } catch (error) {
        if (!(error instanceof RateLimited) || retry >= RATE_LIMIT_RETRIES) throw error
        const wait = error.retryAfterMs ?? RATE_LIMIT_WAIT_MS
        if (Date.now() + wait >= until()) throw error
        await new Promise((resolve) => setTimeout(resolve, wait))
      }
    }
  }
}

export function silence (server: string, error: unknown): SilentServer {
  const problem = error instanceof RateLimited ? 'rate-limited' : error instanceof MalformedAnswer ? 'malformed' : error instanceof CutShort ? 'cut-short' : 'unreachable'
  return { server, problem, detail: error instanceof Error ? error.message : String(error) }
}

/** How long the rest are waited for once enough have answered: a healthy server on the same link is that close behind, even one with round trips of 600 ms and a lost packet. */
export const GRACE_MS = 4_000

/**
 * The answers of `asked`, each request made at once: all of them, or, once `enough` holds of those in, those that arrive
 * within `GRACE_MS` more. A server in `laggards` (it gave nothing to an earlier request of this attempt) is not waited for once `enough` holds.
 * One left out keeps running and its answer is dropped. `ask` never rejects.
 */
export async function collect<T> (asked: readonly string[], ask: (server: string) => Promise<T>, enough: (answers: ReadonlyMap<string, T>) => boolean, laggards: ReadonlySet<string> = new Set()): Promise<ReadonlyMap<string, T>> {
  const answers = new Map<string, T>()
  if (asked.length === 0) return answers
  let finish: () => void = () => {}
  const done = new Promise<void>((resolve) => { finish = resolve })
  let grace: ReturnType<typeof setTimeout> | undefined
  let closed = false
  for (const server of asked) {
    // orivon:floating-ok -- `ask` never rejects: each caller turns a failed request into its answer
    void ask(server).then((answer) => {
      if (closed) return
      answers.set(server, answer)
      const missing = asked.filter((s) => !answers.has(s))
      if (missing.length === 0) { finish(); return }
      if (!enough(answers)) return
      if (missing.every((s) => laggards.has(s))) finish()
      else grace ??= setTimeout(finish, GRACE_MS)
    })
  }
  try {
    await done
  } finally {
    closed = true
    clearTimeout(grace)
  }
  return new Map(answers)
}
