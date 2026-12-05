// How the host asks main whether the word of the installed reader behind a row counts as the check of the bytes it serves. A question main does not answer in time, answers
// with anything but a yes, or that this host cannot hold at once, is a word that does not count: nothing here ever decides a rating, and a missing answer never lets a read through.

import type { FromHost, ReaderWordAnswer } from './protocol.js'

/** The most questions waiting on main at once, and how long one may wait: main may itself wait for the providers' word on a reader before it answers. */
export const MAX_PENDING_READERS = 64
export const READER_ANSWER_TIMEOUT_MS = 15_000

export interface ReaderWordAsker {
  /** Whether the word of the reader behind `row` counts. Never rejects: any failure of the ask is `false`. */
  readonly counts: (row: string) => Promise<boolean>
  /** Main's answer. One for a question that is not waiting (late, repeated, never asked), or that names another row than the one asked about, is dropped: the question stays waiting for its own answer. */
  readonly receive: (answer: ReaderWordAnswer) => void
}

export interface ReaderWordAskerDeps {
  readonly post: (message: FromHost) => void
  readonly timeoutMs?: number
}

export function createReaderWordAsker (deps: ReaderWordAskerDeps): ReaderWordAsker {
  let nextId = 1
  const waiting = new Map<number, { readonly row: string, readonly settle: (counts: boolean) => void }>()
  return {
    counts: async (row) => {
      if (waiting.size >= MAX_PENDING_READERS) return false
      const id = nextId++
      return await new Promise<boolean>((resolve) => {
        const timer = setTimeout(() => { waiting.delete(id); resolve(false) }, deps.timeoutMs ?? READER_ANSWER_TIMEOUT_MS)
        waiting.set(id, { row, settle: (counts) => { clearTimeout(timer); resolve(counts) } })
        try {
          deps.post({ type: 'reader-word', id, row })
        } catch {
          clearTimeout(timer)
          waiting.delete(id)
          resolve(false)
        }
      })
    },
    receive: (answer) => {
      const asked = waiting.get(answer.id)
      if (asked === undefined || asked.row !== answer.row) return
      waiting.delete(answer.id)
      asked.settle(answer.counts === true)
    }
  }
}
