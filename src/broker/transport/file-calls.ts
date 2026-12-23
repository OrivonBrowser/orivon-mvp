// The line file calls stand in. A file call has no rate: what holds one back is only how many of its origin's run at
// once. The rest wait here, bounded by the bytes they hold in the browser's process and not by their number, and the
// ones whose work grows with what they name also take turns among themselves (DESIGN.md).

import { LIMITS } from '../../contracts/index.js'
import { fail } from '../errors.js'
import type { ControlMethod } from './ipc-validation.js'
import { RATE_REFUSAL_MESSAGE } from './token-bucket.js'

/**
 * Every file call that shows no dialog: those that name a path, on the app's own files (`fs.*`) or inside a picked
 * folder (`fs.dir*`), and those on an open file handle. `fs.userSelected` is not one: it shows a dialog.
 */
export const FILE_CALL_METHODS: ReadonlySet<string> = new Set<ControlMethod>([
  'fs.readFile', 'fs.writeFile', 'fs.mkdir', 'fs.readdir', 'fs.stat', 'fs.rm', 'fs.rename', 'fs.open',
  'fs.rmdir', 'fs.utimes', 'fs.chmod', 'fs.dirRmdir',
  'fs.dirReaddir', 'fs.dirStat', 'fs.dirMkdir', 'fs.dirRm', 'fs.dirRename', 'fs.dirReadFile', 'fs.dirWriteFile', 'fs.dirOpen',
  'fs.read', 'fs.write', 'fs.fstat', 'fs.truncate', 'fs.sync', 'fs.close'
])

/** The calls that move a whole file or list a folder: each can cost the main thread a tenth of a second. */
const LARGE_METHODS: ReadonlySet<string> = new Set<ControlMethod>([
  'fs.readFile', 'fs.writeFile', 'fs.readdir', 'fs.dirReadFile', 'fs.dirWriteFile', 'fs.dirReaddir'
])

/**
 * How many of one origin's file calls run at once, those on picked folders apart from the rest. Together they are
 * `LIMITS.inFlightOperations`, so file calls on their own never find the broker's in-flight budget full.
 */
export const PICKED_AT_ONCE = LIMITS.inFlightOperations / 4
export const OWN_AT_ONCE = LIMITS.inFlightOperations - PICKED_AT_ONCE
export const LARGE_AT_ONCE = 2
/** The bytes one origin's waiting file calls may hold. A call alone in the line passes whatever its size. */
export const MAX_WAITING_BYTES = 512 * 1024 * 1024
/** What a waiting call costs beside its data: the request, its timer and its promises. */
export const WAITING_CALL_BYTES = 4 * 1024

/** The bytes a call holds while it waits: what it costs to keep, and the strings and data of its payload. Read before the payload is validated. */
export function heldBytes (payload: unknown): number {
  let bytes = WAITING_CALL_BYTES
  if (typeof payload !== 'object' || payload === null) return bytes
  for (const value of Object.values(payload)) {
    if (typeof value === 'string') bytes += value.length * 2
    else if (ArrayBuffer.isView(value)) bytes += value.byteLength
  }
  return bytes
}

export interface FileCall {
  readonly method: string
  readonly payload: unknown
  /** Fired when the caller has stopped waiting: a call still in line is then not run. */
  readonly abandoned: AbortSignal
}

export interface FileLine {
  run: <T>(origin: string, call: FileCall, work: () => Promise<T>) => Promise<T>
  /** Origins with calls running or waiting. */
  size: () => number
}

export interface FileLineOptions {
  readonly ownAtOnce?: number
  readonly pickedAtOnce?: number
  readonly largeAtOnce?: number
  readonly maxWaitingBytes?: number
}

/** A call waiting for a turn; `take` is null once it has gone. */
interface Waiter { take: (() => void) | null }

/** `atOnce` turns, handed out in the order asked for. A waiter that gave up is left in the queue and passed over. */
interface Turns { running: number, waiting: number, readonly atOnce: number, queue: Waiter[], head: number }

const turns = (atOnce: number): Turns => ({ running: 0, waiting: 0, atOnce, queue: [], head: 0 })

const gaveUp = (): Error => fail('timeout', 'this file call was given up before its turn')

function free (of: Turns): boolean {
  return of.running < of.atOnce && of.waiting === 0
}

/** Drops the part of the queue already passed, once it is most of it: an array shifted one at a time costs its length each time. */
function compact (of: Turns): void {
  if (of.waiting === 0) { of.queue = []; of.head = 0 }
  else if (of.head > 1024 && of.head * 2 > of.queue.length) { of.queue = of.queue.slice(of.head); of.head = 0 }
}

/** Hands a turn on: straight to the oldest waiter, so that a newcomer cannot take it between the two. */
function pass (of: Turns): void {
  while (of.head < of.queue.length) {
    const next = of.queue[of.head++] as Waiter
    const take = next.take
    if (take === null) continue
    next.take = null
    of.waiting -= 1
    compact(of)
    take()
    return
  }
  of.running -= 1
}

/** Resolves holding a turn, or rejects 'timeout' holding none once `abandoned` fires. */
async function waitForTurn (of: Turns, abandoned: AbortSignal): Promise<void> {
  if (abandoned.aborted) throw gaveUp()
  await new Promise<void>((resolve, reject) => {
    const waiter: Waiter = { take: () => { abandoned.removeEventListener('abort', leave); resolve() } }
    const leave = (): void => {
      waiter.take = null
      of.waiting -= 1
      compact(of)
      reject(gaveUp())
    }
    abandoned.addEventListener('abort', leave, { once: true })
    of.queue.push(waiter)
    of.waiting += 1
  })
}

interface Line { readonly all: Turns, readonly large: Turns }

export function createFileLine ({
  ownAtOnce = OWN_AT_ONCE, pickedAtOnce = PICKED_AT_ONCE, largeAtOnce = LARGE_AT_ONCE, maxWaitingBytes = MAX_WAITING_BYTES
}: FileLineOptions = {}): FileLine {
  // A picked folder's calls have a line of their own, so that a drive the person picked, and that no longer answers,
  // holds up that folder's calls and never the app's own files.
  const lines = new Map<string, Line>()
  const waitingBytes = new Map<string, number>()

  /** Counts a call's bytes as waiting and returns what stops counting them; refuses past the bound. */
  function hold (origin: string, bytes: number): () => void {
    const held = waitingBytes.get(origin) ?? 0
    if (held > 0 && held + bytes > maxWaitingBytes) throw fail('limit', RATE_REFUSAL_MESSAGE)
    waitingBytes.set(origin, held + bytes)
    let counted = true
    return () => {
      if (!counted) return
      counted = false
      const left = (waitingBytes.get(origin) ?? 0) - bytes
      if (left > 0) waitingBytes.set(origin, left)
      else waitingBytes.delete(origin)
    }
  }

  return {
    async run (origin, { method, payload, abandoned }, work) {
      const picked = method.startsWith('fs.dir')
      const key = `${picked ? 'picked' : 'own'} ${origin}`
      let line = lines.get(key)
      if (line === undefined) {
        line = { all: turns(picked ? pickedAtOnce : ownAtOnce), large: turns(largeAtOnce) }
        lines.set(key, line)
      }
      const wanted = LARGE_METHODS.has(method) ? [line.large, line.all] : [line.all]
      const held: Turns[] = []
      let release: (() => void) | undefined
      try {
        for (const next of wanted) {
          // A free turn is taken in the same turn of the loop, so a call that need not wait holds no bytes.
          if (free(next)) next.running += 1
          else {
            release ??= hold(origin, heldBytes(payload))
            await waitForTurn(next, abandoned)
          }
          held.push(next)
        }
        release?.()
        if (abandoned.aborted) throw gaveUp()
        return await work()
      } finally {
        release?.()
        for (const turn of held) pass(turn)
        if (line.all.running === 0 && line.all.waiting === 0 && line.large.running === 0 && line.large.waiting === 0) lines.delete(key)
      }
    },
    size: () => lines.size
  }
}
