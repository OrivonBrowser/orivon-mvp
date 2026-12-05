// How the host asks main whether the word of the installed reader behind a row counts as the check of the bytes it serves. A question main does not answer in time, answers
// with anything but a yes, or that this host cannot hold at once, is a word that does not count: nothing here ever decides a rating, and a missing answer never lets a read through.
// Every file a page loads asks for its own answer, so main's answer for a row is kept for a few seconds and shared with the asks made while it is awaited: a page of many files
// costs main one question a row, not one a file. An answer is kept only when main gave it, and only by this asker, which a host makes once per process: a host that restarts starts with none.
// Nothing tells the host that a rating moved, so what outlives the read it is given for is asked of main afresh (`countsNow`): a document's word, a service worker, a principal's code.

import type { FromHost, ReaderWordAnswer } from './protocol.js'

/** The most questions waiting on main at once, and how long one may wait: main may itself wait for the providers' word on a reader before it answers. */
export const MAX_PENDING_READERS = 64
export const READER_ANSWER_TIMEOUT_MS = 15_000
/** How long main's answer for a row is kept, and for how many rows: a rating that moves is followed within this time. */
export const READER_ANSWER_KEEP_MS = 5_000
export const MAX_KEPT_READERS = 256

export interface ReaderWordAsker {
  /** Whether the word of the reader behind `row` counts, as main said within the last few seconds when it did. Never rejects: any failure of the ask is `false`. For a file of a page, which asks as many times as the page has files. */
  readonly counts: (row: string) => Promise<boolean>
  /**
   * Whether it counts now: always a question of its own to main, never an answer kept and never one already on its way, which may be older than a rating that moved. Its answer is then kept
   * for `counts`. Never rejects. For what outlives the read it answers: the document of a tab, a service worker's script, a principal's code.
   */
  readonly countsNow: (row: string) => Promise<boolean>
  /** Main's answer. One for a question that is not waiting (late, repeated, never asked), or that names another row than the one asked about, is dropped: the question stays waiting for its own answer. */
  readonly receive: (answer: ReaderWordAnswer) => void
  /** Drops every answer kept, as the person's rows or readers changed: the next question for a row is asked of main. */
  readonly forget: () => void
}

export interface ReaderWordAskerDeps {
  readonly post: (message: FromHost) => void
  readonly timeoutMs?: number
  readonly keepMs?: number
  readonly now?: () => number
}

/** What one ask came to: main's own answer, or none (it timed out, could not be posted, or the table was full), which is kept for no one. `seq` is the number the ask was made under: the later the ask, the fresher what main said. */
interface Asked {
  readonly counts: boolean
  readonly answered: boolean
  readonly seq: number
}

export function createReaderWordAsker (deps: ReaderWordAskerDeps): ReaderWordAsker {
  const now = deps.now ?? Date.now
  let nextId = 1
  let epoch = 0
  const waiting = new Map<number, { readonly row: string, readonly settle: (counts: boolean) => void }>()
  const kept = new Map<string, { readonly counts: boolean, readonly until: number, readonly seq: number }>()
  const asking = new Map<string, Promise<boolean>>()
  const ask = async (row: string): Promise<Asked> => {
    if (waiting.size >= MAX_PENDING_READERS) return { counts: false, answered: false, seq: 0 }
    const id = nextId++
    return await new Promise<Asked>((resolve) => {
      const timer = setTimeout(() => { waiting.delete(id); resolve({ counts: false, answered: false, seq: id }) }, deps.timeoutMs ?? READER_ANSWER_TIMEOUT_MS)
      waiting.set(id, { row, settle: (counts) => { clearTimeout(timer); resolve({ counts, answered: true, seq: id }) } })
      try {
        deps.post({ type: 'reader-word', id, row })
      } catch {
        clearTimeout(timer)
        waiting.delete(id)
        resolve({ counts: false, answered: false, seq: id })
      }
    })
  }
  /**
   * Keeps main's answer for `row`, which was asked in `epoch`. An answer a `forget` overtook is for the rows and readers as they were, so it is given to those who asked and kept for none. A yes of an ask made before the
   * ask whose answer is kept (it was answered later) may be older than that rating, so it is dropped: a yes is kept only as the latest ask's. A no is kept whichever ask it came from, since main reads the rating after it has
   * waited for the providers, so an earlier ask's no can be the fresher word, and a no that outlasts a rating that rose costs only a question again once it has been kept as long as it may be. What is kept always carries the highest ask number
   * seen for the row, a no from an older ask included, so a yes from an ask between the two never replaces it.
   */
  const keep = (row: string, result: Asked, epochAsked: number): void => {
    if (!result.answered || epochAsked !== epoch) return
    if ((kept.get(row)?.seq ?? 0) > result.seq && result.counts) return
    const seq = Math.max(result.seq, kept.get(row)?.seq ?? 0)
    if (kept.size >= MAX_KEPT_READERS) kept.clear()
    kept.set(row, { counts: result.counts, until: now() + (deps.keepMs ?? READER_ANSWER_KEEP_MS), seq })
  }
  return {
    countsNow: async (row) => {
      const asked = epoch
      const result = await ask(row)
      keep(row, result, asked)
      return result.counts
    },
    counts: async (row) => {
      const held = kept.get(row)
      if (held !== undefined && held.until > now()) return held.counts
      const underway = asking.get(row)
      if (underway !== undefined) return await underway
      const asked = epoch
      const sharing: Promise<boolean> = ask(row).then((result) => {
        if (asking.get(row) === sharing) asking.delete(row)
        keep(row, result, asked)
        return result.counts
      })
      asking.set(row, sharing)
      return await sharing
    },
    receive: (answer) => {
      const asked = waiting.get(answer.id)
      if (asked === undefined || asked.row !== answer.row) return
      waiting.delete(answer.id)
      asked.settle(answer.counts === true)
    },
    forget: () => { epoch++; kept.clear(); asking.clear() }
  }
}
