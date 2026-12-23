// The path calls whose work grows with what they name: listing a folder, and reading or writing a whole file. One
// token pays for looking at a small thing; a large one is worth more, known only from the size the broker itself sees,
// so the price is paid afterwards, by the next such call of the origin waiting before it starts.
//
// Only a few run at once for one origin, so that no more than that many can start before the first price is known, and
// their answers reach the page a few at a time rather than all in one turn of the main thread. Removing a tree has no
// price: an entry is removed once, so removals are bounded by the calls that made the entries.

import { fail } from '../errors.js'
import type { ControlMethod } from './ipc-validation.js'

/** A listing is one token more for each this many names. */
export const ENTRIES_PER_TOKEN = 256
/** A whole-file read or write is one token more for each this many bytes. */
export const BYTES_PER_TOKEN = 128 * 1024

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

export function createWeighedLane ({ atOnce, maxWaiting, msPerToken, now, sleep = realSleep }: WeighedLaneOptions): WeighedLane {
  const lines = new Map<string, Line>()

  /** Forgets the origins with nothing running, waiting or owing, so that one call does not keep a row for good. */
  function reap (): void {
    for (const [origin, line] of lines) {
      if (line.running === 0 && line.waiting.length === 0 && line.readyAt <= now()) lines.delete(origin)
    }
  }

  return {
    async run (origin, { method, payload, abandoned }, work) {
      reap()
      let line = lines.get(origin)
      if (line === undefined) {
        line = { running: 0, readyAt: 0, waiting: [] }
        lines.set(origin, line)
      }
      if (line.running < atOnce) line.running += 1
      else if (line.waiting.length >= maxWaiting) throw fail('limit', 'this origin has too many file calls waiting')
      // A finishing call hands its turn straight to the next one, so a newcomer cannot take it between the two.
      else await new Promise<void>((resolve) => { (line as Line).waiting.push(resolve) })

      try {
        for (let wait = line.readyAt - now(); wait > 0 && !abandoned.aborted; wait = line.readyAt - now()) await sleep(wait)
        if (abandoned.aborted) throw fail('timeout', 'this file call waited past its budget')
        let result: unknown
        try {
          const done = await work()
          result = done
          return done
        } finally {
          const price = extraTokens(method, payload, result) * msPerToken
          if (price > 0) line.readyAt = Math.max(now(), line.readyAt) + price
        }
      } finally {
        const next = line.waiting.shift()
        if (next === undefined) line.running -= 1
        else next()
      }
    }
  }
}
