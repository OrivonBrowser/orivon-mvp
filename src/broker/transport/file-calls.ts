// The line file calls stand in, in the browser. A file call has no rate: what holds one back is only how many of its
// origin's run at once. The rest wait here, bounded by the bytes they hold in the browser's process and not by their
// number (DESIGN.md). The page holds its own back the same way before sending, so this is the defence against one that
// does not.

import { createFileTurns } from '../../shared/file-turns.js'
import type { FileTurns, FileTurnsOptions } from '../../shared/file-turns.js'
import { fail } from '../errors.js'
import { RATE_REFUSAL_MESSAGE } from './token-bucket.js'

export { FILE_CALL_METHODS } from '../../shared/file-turns.js'

/** The bytes one origin's waiting file calls may hold. A call alone in the line passes whatever its size. */
export const MAX_WAITING_BYTES = 512 * 1024 * 1024
/** What a waiting call costs beside its data: the request, its timer and its promises. */
export const WAITING_CALL_BYTES = 4 * 1024
/** More fields than any file call has. */
const MAX_FIELDS = 16

/**
 * The bytes a call holds while it waits: what it costs to keep, and the strings and data of its payload, a view counted
 * by the whole buffer it keeps alive. Read before the payload is validated, so a payload no file call has (a nested
 * value, whose size nothing here would see) answers undefined.
 */
export function heldBytes (payload: unknown): number | undefined {
  let bytes = WAITING_CALL_BYTES
  if (payload === undefined || payload === null) return bytes
  if (typeof payload !== 'object' || Object.getPrototypeOf(payload) !== Object.prototype) return undefined
  const fields = Object.entries(payload)
  if (fields.length > MAX_FIELDS) return undefined
  for (const [name, value] of fields as Array<[string, unknown]>) {
    bytes += name.length * 2
    if (typeof value === 'string') bytes += value.length * 2
    else if (ArrayBuffer.isView(value)) bytes += value.buffer.byteLength
    else if (value !== undefined && value !== null && typeof value !== 'number' && typeof value !== 'boolean') return undefined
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

export interface FileLineOptions extends FileTurnsOptions {
  readonly maxWaitingBytes?: number
}

const gaveUp = (): Error => fail('timeout', 'this file call was given up before its turn')

export function createFileLine ({ maxWaitingBytes = MAX_WAITING_BYTES, ...atOnce }: FileLineOptions = {}): FileLine {
  const lines = new Map<string, FileTurns>()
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
      let line = lines.get(origin)
      if (line === undefined) {
        line = createFileTurns(atOnce)
        lines.set(origin, line)
      }
      let release: (() => void) | undefined
      let leave: (() => void) | null = null
      try {
        leave = line.tryEnter(method)
        if (leave === null) {
          const bytes = heldBytes(payload)
          if (bytes === undefined) throw fail('invalid', `${method}: the arguments are not the shape it takes`)
          release = hold(origin, bytes)
          leave = await line.enter(method, abandoned, gaveUp)
        }
        release?.()
        if (abandoned.aborted) throw gaveUp()
        return await work()
      } finally {
        release?.()
        leave?.()
        if (line.idle()) lines.delete(origin)
      }
    },
    size: () => lines.size
  }
}
