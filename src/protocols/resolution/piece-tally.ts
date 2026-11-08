// How a source that checks content one piece at a time says how far it has got ("a.gateway: 1.2 KB, 5 blocks checked"). The loop that
// counts runs once per block or chunk, so it counts with plain numbers and builds a line only when one is due.

import type { StepReport } from './progress.js'
import { bytesText } from './progress-words.js'

/** The fewest milliseconds between two lines a tally says: the loading screen merges what it is told, but each line is a string built in the loop that is being counted. */
export const REPORT_INTERVAL_MS = 250

/** The most characters of a source's name a line carries, so the count at its end is never what a long name cuts off. */
const MAX_SOURCE_CHARS = 40

/** What a piece is called, in the singular and the plural: "block" and "blocks". */
export interface PieceNoun {
  readonly one: string
  readonly many: string
  /** What has been done to the pieces counted. Default: "checked". */
  readonly done?: string
}

/** The host of `address`, with its port, and nothing that follows it (no user, path, query or fragment); undefined when `address` is not an address. */
export function hostOf (address: string): string | undefined {
  try {
    const { host } = new URL(address)
    return host === '' ? undefined : host
  } catch {
    return undefined
  }
}

export const clipped = (name: string): string => name.length <= MAX_SOURCE_CHARS ? name : `${name.slice(0, MAX_SOURCE_CHARS - 1)}...`

/** The line a tally says ("a.gateway: 1.2 KB, 5 blocks checked"), or "5 of 12 blocks checked" when the total is known. */
export function countLine (source: string, bytes: number, pieces: number, noun: PieceNoun, total?: number): string {
  const count = total === undefined ? `${String(pieces)} ${pieces === 1 ? noun.one : noun.many}` : `${String(pieces)} of ${String(total)} ${total === 1 ? noun.one : noun.many}`
  return `${clipped(source)}: ${bytesText(bytes)}, ${count} ${noun.done ?? 'checked'}`
}

export class PieceTally {
  private pieces = 0
  private bytes = 0
  private answered: string | undefined
  private lastAt = Number.NEGATIVE_INFINITY
  private unsaid = false
  private total: number | undefined

  /**
   * `sourceOf` names the source in a line from the address of the last one that sent a piece (undefined before any did): a node by its
   * name, a gateway by its host. A tally says at most one line each `REPORT_INTERVAL_MS`, and each line has a count the last did not.
   */
  constructor (
    private readonly report: StepReport,
    private readonly noun: PieceNoun,
    private readonly sourceOf: (answeredBy: string | undefined) => string,
    private readonly now: () => number = Date.now
  ) {}

  /** The address that sent the piece being checked, for the line that counts it. */
  answeredBy (address: string): void {
    this.answered = address
  }

  /** How many pieces the read has in all, once that is known: the lines then say "5 of 12" and how far along that is. */
  plan (total: number): void {
    this.total = total
  }

  /** One more piece counted, of `bytes`. */
  add (bytes: number): void {
    this.pieces++
    this.bytes += bytes
    this.unsaid = true
    if (this.now() - this.lastAt >= REPORT_INTERVAL_MS) this.say()
  }

  /** Says the count now when pieces were checked since the last line: for the end of a read, which no later piece would say. */
  flush (): void {
    if (this.unsaid) this.say()
  }

  private say (): void {
    this.unsaid = false
    this.lastAt = this.now()
    const along = this.total === undefined || this.total <= 0 ? undefined : Math.min(1, this.pieces / this.total)
    this.report(countLine(this.sourceOf(this.answered), this.bytes, this.pieces, this.noun, this.total), along)
  }
}
