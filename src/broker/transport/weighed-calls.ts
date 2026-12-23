// The path calls whose work grows with what they name: listing a folder, and reading or writing a whole file. One
// token pays for looking at a small thing; a large one is worth more, known only from the size the broker itself sees,
// so the price is paid afterwards, by the next such call of the origin waiting before it starts.
//
// Only a few run at once for one origin, so that no more than that many can start before the first price is known, and
// their answers reach the page a few at a time rather than all in one turn of the main thread. Removing a tree has no
// price: an entry is removed once, so removals are bounded by the calls that made the entries.

import { fail } from '../errors.js'
import type { ControlMethod } from './ipc-validation.js'
import { RATE_REFUSAL_MESSAGE } from './token-bucket.js'

/** A listing is one token more for each this many names. */
export const ENTRIES_PER_TOKEN = 256
/** A whole-file read or write is one token more for each this many bytes. */
export const BYTES_PER_TOKEN = 128 * 1024
/**
 * The longest a price keeps the next call waiting, for one large thing or several together: a whole file has no size
 * cap, and the page stops waiting for an `fs` call after 15 s, so an unbounded price would fail the origin's other calls.
 */
export const MAX_PRICE_WAIT_MS = 5_000

const LISTINGS: ReadonlySet<string> = new Set<ControlMethod>(['fs.readdir', 'fs.dirReaddir'])
const READS: ReadonlySet<string> = new Set<ControlMethod>(['fs.readFile', 'fs.dirReadFile'])
const WRITES: ReadonlySet<string> = new Set<ControlMethod>(['fs.writeFile', 'fs.dirWriteFile'])

export function isWeighedMethod (method: string): boolean {
  return LISTINGS.has(method) || READS.has(method) || WRITES.has(method)
}

/**
 * The tokens a finished call costs beyond the one it was admitted with. A write is priced by what the page sent, whether
 * or not the call succeeded; a listing or a read by what came back.
 */
export function extraTokens (method: string, payload: unknown, result: unknown): number {
  if (LISTINGS.has(method)) return Array.isArray(result) ? Math.floor(result.length / ENTRIES_PER_TOKEN) : 0
  const bytes = WRITES.has(method) ? (payload as { data?: unknown } | null)?.data : result
  return bytes instanceof Uint8Array ? Math.floor(bytes.byteLength / BYTES_PER_TOKEN) : 0
}

export interface WeighedLaneOptions {
  /** Calls of one origin that may run at once. */
  readonly atOnce: number
  /** Calls of one origin that may wait for a turn; one more is refused 'limit' (never an unbounded queue, T11b). */
  readonly maxWaiting: number
  /**
   * Bytes of writes one origin may have waiting for a turn; a write that would pass it is refused 'limit', except when
   * none is waiting. They stay in the broker's process until their call runs.
   */
  readonly maxWaitingBytes: number
  /** What a token is worth: the milliseconds the path-call budget takes to refill it. */
  readonly msPerToken: number
  readonly now: () => number
  readonly sleep?: (ms: number) => Promise<void>
}

export interface WeighedCall {
  readonly method: string
  readonly payload: unknown
  /** Fired when the caller has stopped waiting: a call still in line is then not run. */
  readonly abandoned: AbortSignal
}

export interface WeighedLane {
  run: <T>(origin: string, call: WeighedCall, work: () => Promise<T>) => Promise<T>
}

interface Line { running: number, readyAt: number, readonly waiting: Array<() => void> }

async function realSleep (ms: number): Promise<void> {
  await new Promise<void>((resolve) => { setTimeout(resolve, ms) })
}

const gaveUp = (): Error => fail('timeout', 'this file call waited past its budget')

/** `waited`, or a 'timeout' as soon as `abandoned` fires, whichever is first. `leave` then undoes the wait. */
async function unlessAbandoned (waited: Promise<void>, abandoned: AbortSignal, leave: () => void = () => {}): Promise<void> {
  if (abandoned.aborted) { leave(); throw gaveUp() }
  await new Promise<void>((resolve, reject) => {
    const give = (): void => { leave(); reject(gaveUp()) }
    abandoned.addEventListener('abort', give, { once: true })
    void waited.then(() => { abandoned.removeEventListener('abort', give); resolve() }) // orivon:floating-ok -- a timer or a turn, neither rejects
  })
}

export function createWeighedLane ({ atOnce, maxWaiting, maxWaitingBytes, msPerToken, now, sleep = realSleep }: WeighedLaneOptions): WeighedLane {
  // A picked folder's calls have a line of their own, so that a drive the person picked, and that no longer answers,
  // holds up that folder's calls and never the app's own files.
  const lines = new Map<string, Line>()
  const waitingBytes = new Map<string, number>()

  /** How long `line`'s price still keeps the next call. A clock set back leaves `readyAt` further off than any price sets it: then nothing is owed. */
  function owed (line: Line): number {
    const wait = line.readyAt - now()
    return wait > MAX_PRICE_WAIT_MS ? 0 : wait
  }

  /** Forgets the lines with nothing running, waiting or owing, so that one call does not keep a row for good. */
  function reap (): void {
    for (const [key, line] of lines) {
      if (line.running === 0 && line.waiting.length === 0 && owed(line) <= 0) lines.delete(key)
    }
  }

  /** Counts a write's bytes as waiting, and returns what stops counting them; refuses past the bound. */
  function hold (origin: string, bytes: number): () => void {
    const held = waitingBytes.get(origin) ?? 0
    if (bytes > 0 && held > 0 && held + bytes > maxWaitingBytes) throw fail('limit', RATE_REFUSAL_MESSAGE)
    if (bytes > 0) waitingBytes.set(origin, held + bytes)
    let counted = bytes > 0
    return () => {
      if (!counted) return
      counted = false
      const left = (waitingBytes.get(origin) ?? 0) - bytes
      if (left > 0) waitingBytes.set(origin, left)
      else waitingBytes.delete(origin)
    }
  }

  /** Takes a turn in `line`, waiting for one; the returned call hands it on. */
  async function turn (line: Line, abandoned: AbortSignal): Promise<() => void> {
    const pass = (): void => {
      const next = line.waiting.shift()
      if (next === undefined) line.running -= 1
      else next()
    }
    if (line.running < atOnce) {
      line.running += 1
      return pass
    }
    if (line.waiting.length >= maxWaiting) throw fail('limit', RATE_REFUSAL_MESSAGE)
    // A finishing call hands its turn straight to the next one, so a newcomer cannot take it between the two.
    let wake: () => void = () => {}
    const woken = new Promise<void>((resolve) => { wake = resolve })
    line.waiting.push(wake)
    await unlessAbandoned(woken, abandoned, () => {
      const at = line.waiting.indexOf(wake)
      if (at >= 0) line.waiting.splice(at, 1)
      // Already handed the turn, in the same tick the caller gave up.
      else pass()
    })
    return pass
  }

  return {
    async run (origin, { method, payload, abandoned }, work) {
      reap()
      const key = `${method.startsWith('fs.dir') ? 'picked' : 'own'} ${origin}`
      let line = lines.get(key)
      if (line === undefined) {
        line = { running: 0, readyAt: 0, waiting: [] }
        lines.set(key, line)
      }
      const sent = WRITES.has(method) ? (payload as { data?: unknown } | null)?.data : undefined
      const release = hold(origin, sent instanceof Uint8Array ? sent.byteLength : 0)
      try {
        const pass = await turn(line, abandoned)
        try {
          for (let wait = owed(line); wait > 0; wait = owed(line)) await unlessAbandoned(sleep(wait), abandoned)
          if (abandoned.aborted) throw gaveUp()
          release()
          let result: unknown
          try {
            const done = await work()
            result = done
            return done
          } finally {
            const price = extraTokens(method, payload, result) * msPerToken
            if (price > 0) line.readyAt = Math.min(now() + Math.max(0, owed(line)) + price, now() + MAX_PRICE_WAIT_MS)
          }
        } finally {
          pass()
        }
      } finally {
        release()
      }
    }
  }
}
