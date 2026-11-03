// The failures Orivon showed the person in this run that are not crashes (a node that did not start, a site's files
// that could not be checked), kept so a report can be about one. A note holds the words Orivon showed and a short
// reason code, never free text, so it can travel in a report's `diagnostics` block; what else the failure said goes to
// the log (diagnostics-service.ts). Pure: the clock and the randomness come in as arguments.
import { idFromBytes, stamp } from './crash-records.js'

export interface ProblemNote {
  /** 16 lowercase hex characters. It stays the same while the same area and summary are noted again in this run. */
  readonly id: string
  /** The part of Orivon, as a short tag: `ipfs-node`, `light-client`, `app-setup`. */
  readonly area: string
  /** The words Orivon showed the person. */
  readonly summary: string
  /** A short machine reason, such as `ERR_NAME_NOT_RESOLVED` or `exit-1`. */
  readonly code?: string
  /** When it was first noted: `YYYY-MM-DDTHH:MM:SSZ`, UTC. */
  readonly at: string
  /** When it was last noted. */
  readonly lastAt: string
  /** How many times it was noted. */
  readonly count: number
}

/** What a place that shows a failure tells diagnostics about it. */
export interface NewProblem {
  /** Lowercase letters, digits and hyphens, 1 to 32 of them. */
  readonly area: string
  /** The words shown to the person, without an address or a path: a scheme-prefixed address in it is replaced. Cut to 200 characters. */
  readonly summary: string
  /** Letters, digits and `_ . : -`, 1 to 64 of them; one that does not fit is left out. */
  readonly code?: string
  /** What else is known: an error message, the first lines of a stack, a state the person did not see. It reaches the log line only, never the note. */
  readonly detail?: string
}

/** How many notes a run keeps. */
export const MAX_NOTES = 30
export const SUMMARY_CHARS = 200
/** A note noted again sooner than this after its last log line writes no new one, so a failure that loops cannot fill the log. */
export const LOG_AGAIN_MS = 60_000
export const DETAIL_CHARS = 400
export const DETAIL_FRAMES = 5

const AREA = /^[a-z0-9-]{1,32}$/
const CODE = /^[A-Za-z0-9_.:-]{1,64}$/
const ADDRESS = /\b[a-z][a-z0-9+.-]*:\/\/\S*/gi

function summaryOf (text: string): string {
  return text.replace(ADDRESS, '[address]').replace(/\s+/g, ' ').trim().slice(0, SUMMARY_CHARS)
}

/** `detail` on one line: its first lines joined by ` | `, a stack cut after its fifth frame, and the whole cut to 400 characters. */
export function detailText (detail: string): string {
  const kept: string[] = []
  let frames = 0
  for (const line of detail.split('\n')) {
    const text = line.trim()
    if (text === '') continue
    if (text.startsWith('at ')) {
      if (frames === DETAIL_FRAMES) break
      frames += 1
    }
    kept.push(text)
  }
  return kept.join(' | ').slice(0, DETAIL_CHARS)
}

/** The one console line a note is logged as, which is how a reader of a log finds what a report is about. */
export function problemLine (note: ProblemNote, detail?: string): string {
  const shown = detail === undefined ? '' : detailText(detail)
  return `[problem ${note.id}] ${note.area}: ${note.summary}${note.code === undefined ? '' : ` (${note.code})`}${shown === '' ? '' : ` -- ${shown}`}`
}

export class ProblemNotes {
  /** The one noted longest ago first. */
  private kept: ProblemNote[] = []
  private readonly written = new Map<string, { readonly atMs: number, readonly line: string }>()

  constructor (private readonly randomBytes: (count: number) => Uint8Array) {}

  /** The note for this failure: a new one, or the earlier one of the same area and summary with its time, count and code brought up to date. Undefined when the area or the summary is not acceptable. */
  note (problem: NewProblem, nowMs: number): ProblemNote | undefined {
    const summary = summaryOf(problem.summary)
    if (!AREA.test(problem.area) || summary === '') return undefined
    const earlier = this.kept.find((note) => note.area === problem.area && note.summary === summary)
    const code = problem.code !== undefined && CODE.test(problem.code) ? problem.code : earlier?.code
    const now = stamp(nowMs)
    const note: ProblemNote = {
      id: earlier?.id ?? idFromBytes(this.randomBytes(8)),
      area: problem.area,
      summary,
      ...(code === undefined ? {} : { code }),
      at: earlier?.at ?? now,
      lastAt: now,
      count: (earlier?.count ?? 0) + 1
    }
    this.kept = [...this.kept.filter((entry) => entry !== earlier), note].slice(-MAX_NOTES)
    for (const id of this.written.keys()) if (!this.kept.some((entry) => entry.id === id)) this.written.delete(id)
    return note
  }

  /** Whether a log line for this note is due: it has none yet, or its last was written a minute ago or more. */
  logDue (id: string, nowMs: number): boolean {
    const last = this.written.get(id)
    return last === undefined || nowMs - last.atMs >= LOG_AGAIN_MS
  }

  /** Records that `line`, as the log holds it, was written for this note now. */
  logged (id: string, nowMs: number, line: string): void {
    if (this.kept.some((note) => note.id === id)) this.written.set(id, { atMs: nowMs, line })
  }

  /** The line most recently written for a note: what a report puts first when the log has since lost it. */
  lineOf (id: string): string | undefined {
    return this.written.get(id)?.line
  }

  /** Newest first. */
  list (): ProblemNote[] {
    return [...this.kept].reverse()
  }
}
