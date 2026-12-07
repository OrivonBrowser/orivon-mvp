// The failure of an integration, as a problem to note so a report can be about it, and the notes made of them. The Available
// networks popup and the Integrations page's Health view both show a failing integration; they note it here, so one failure
// has one note whichever of them is asked for a report. Electron-free: the clock comes in, and diagnostics is reached through the hook.

import type { IntegrationHealth } from '../../integrations/health.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import { noteProblem, problemReportPath, REMEMBERED_NOTES } from '../diagnostics/problem-hook.js'
import { LOG_AGAIN_MS } from '../diagnostics/problem-notes.js'
import type { NewProblem } from '../diagnostics/problem-notes.js'
import { typeWords } from './install-refusals.js'

/** One integration as a page or the popup knows it. */
export interface ProblemRow {
  readonly id: string
  readonly name: string
  /** What it is, in the words the install question uses: `Ethereum node`, `tunnel`. */
  readonly typeWords: string
  readonly health: IntegrationHealth
  /** The row is one the browser's own build carries (a package), so what it is called is Orivon's and not a site's. */
  readonly shipped?: true
}

/** The first of `rows` that reads as a problem, by the health `healthOf` gives it, as the row a note is made for; `carried` tells the rows of the packages the build carries. */
export function firstProblemRow (rows: readonly IntegrationEntry[], healthOf: (entry: IntegrationEntry) => IntegrationHealth, carried?: (origin: string | undefined) => boolean): ProblemRow | undefined {
  return rows
    .map((row): ProblemRow => ({ id: row.id, name: row.name, typeWords: typeWords(row.type), health: healthOf(row), ...(carried?.(row.origin) === true ? { shipped: true as const } : {}) }))
    .find((row) => integrationProblem(row) !== undefined)
}

const BUILT_IN_PREFIX = 'builtin:'
/** How much of a row's id and name the log line keeps; the line is cut to a few hundred characters whole. */
const ID_CHARS = 120
const NAME_CHARS = 80

/**
 * The problem to note for a row that is failing, or that Orivon could not start, and undefined for any other. The summary is
 * fixed words, because it reaches a report's `diagnostics` block: a built-in, or a row of a package the build carries, is named; an
 * integration someone else wrote is only a thing the person installed, of its kind. The reason, the name and the id reach the log only.
 */
export function integrationProblem (row: ProblemRow): NewProblem | undefined {
  const { health } = row
  if (health.status !== 'failing' && !(health.status === 'needs-setup' && health.startFailed === true)) return undefined
  const subject = row.id.startsWith(BUILT_IN_PREFIX) || row.shipped === true ? row.name : `An integration you installed (${row.typeWords})`
  const lines = [`row ${row.id.slice(0, ID_CHARS)}`, `name ${row.name.slice(0, NAME_CHARS)}`, health.reason]
  if (health.status === 'failing') lines.push(`${String(health.strikes)} strikes, since ${isoOf(health.since)}`)
  return {
    area: 'integration',
    summary: `${subject}: ${health.status === 'failing' ? 'Failing' : 'Could not start'}.`,
    code: health.status === 'failing' ? 'failing' : 'not-started',
    detail: lines.join('\n')
  }
}

const isoOf = (ms: number): string => Number.isFinite(ms) ? new Date(ms).toISOString() : 'an unknown time'

/** The note made for one integration, the words it was made for, and when. */
interface Held {
  readonly id: string
  readonly words: string
  readonly at: number
}

/**
 * The note made for each integration that is failing, keyed by the row's id. A failure that goes on is noted again once a
 * minute and not on every look, so the note's count says how long it lasted; an integration that no longer fails is
 * forgotten, so a report is never opened about what works. Only the latest `REMEMBERED_NOTES` are kept.
 */
export class IntegrationNotes {
  private readonly held = new Map<string, Held>()

  /** The note of this row: the one made before for the same words within the minute, or a new one. Undefined for a row that does not fail, and when diagnostics made no note; either way nothing is held for it. */
  note (row: ProblemRow, nowMs: number): string | undefined {
    const problem = integrationProblem(row)
    if (problem === undefined) { this.held.delete(row.id); return undefined }
    const words = `${problem.area} ${problem.summary}`
    const earlier = this.held.get(row.id)
    if (earlier?.words === words && nowMs - earlier.at < LOG_AGAIN_MS) return earlier.id
    const id = noteProblem(problem)
    this.held.delete(row.id)
    if (id === undefined) return undefined
    this.held.set(row.id, { id, words, at: nowMs })
    for (const oldest of this.held.keys()) {
      if (this.held.size <= REMEMBERED_NOTES) break
      this.held.delete(oldest)
    }
    return id
  }

  /** Notes the rows a surface shows and forgets the ones among them that work. One integration can have a row for each code it answers: the row that fails decides. */
  sync (rows: readonly ProblemRow[], nowMs: number): void {
    const chosen = new Map<string, ProblemRow>()
    for (const row of rows) {
      const held = chosen.get(row.id)
      if (held === undefined || (integrationProblem(held) === undefined && integrationProblem(row) !== undefined)) chosen.set(row.id, row)
    }
    for (const row of chosen.values()) this.note(row, nowMs)
  }

  /** Where a report about this integration opens: only for an id this has a note for, never for a name a caller picks. */
  reportPath (id: unknown): string | undefined {
    const held = typeof id === 'string' ? this.held.get(id) : undefined
    return held === undefined ? undefined : problemReportPath(held.id)
  }

  /** Whether a note is held for this id. */
  has (id: string): boolean {
    return this.held.has(id)
  }

  clear (): void {
    this.held.clear()
  }
}

/** The one the popup and the Health view share. */
export const integrationNotes = new IntegrationNotes()
