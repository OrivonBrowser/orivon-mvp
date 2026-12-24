// The line the host leaves in the log about how long a page load took: one when the load ends, with when each step began and ended.
// It names stages, states, times and words this build wrote or carries, never what was opened: a step's label and detail carry the name, the address
// or a server's words, and `by` may carry the own name of an integration the person installed.

import type { LoadProgress, LoadStep, LoadSteps } from '../../resolution/progress.js'
import { BUILTIN_ROW_IDS, rowNameOf } from '../../resolution/load-order.js'
import type { InstalledRows } from '../../resolution/load-order.js'
import { RESOLVER_TITLES } from '../../resolution/records.js'
import { tunnelNameOf, tunnelOfTable } from '../tunnel-words.js'

/** The longest line written. Main's log ring cuts a line at 2000 characters, its time stamp and level included (31 at most). */
export const MAX_LOAD_LINE = 1900

/** A load that did no step but its page's and went well is written only when it took this long: every document of a remembered site is such a load. */
export const QUIET_PAGE_LOAD_MS = 2_000

/** What a step is said to be done by when `by` is not a word of this build. */
const INSTALLED = 'installed'

/** The words this build wrote for who does a step; `Orivon` is a step whose doer gave no name, `Name resolver` one that walks several. */
const OWN_WORDS: ReadonlySet<string> = new Set([
  'Orivon',
  'Name resolver',
  ...RESOLVER_TITLES,
  ...BUILTIN_ROW_IDS.map((id) => rowNameOf(id)),
  tunnelNameOf('socks5'),
  tunnelNameOf('t-none'),
  tunnelOfTable({ hasAnswered: () => true, watch: () => () => {} } as never, 'browser', undefined).name
])

/** The names of the rows that packages the build carries brought (`InstalledRow.preinstalled`), as a step says who does it. */
export const carriedNames = (installed: InstalledRows): ReadonlySet<string> => new Set(Object.entries(installed).flatMap(([id, row]) => row.preinstalled === true ? [rowNameOf(id, installed)] : []))

const NONE_CARRIED: ReadonlySet<string> = new Set()

const wholeMs = (value: number): number => Number.isFinite(value) ? Math.max(0, Math.round(value)) : 0

/** `who start-end`, with `?` for an end a step does not have, and the state when it is not `done`. */
function stepWords (step: LoadStep, carried: ReadonlySet<string>): string {
  const who = OWN_WORDS.has(step.by) || carried.has(step.by) ? step.by : INSTALLED
  const range = `${String(wholeMs(step.startedMs))}-${step.endedMs === undefined ? '?' : String(wholeMs(step.endedMs))}`
  return [who, range, ...(step.state === 'done' ? [] : [step.state])].join(' ')
}

/**
 * The line for a load that ended, or undefined when there is nothing to say: a load not over, and a page served again that went well in less
 * than `QUIET_PAGE_LOAD_MS`. `now` is the clock of the load's steps; the times are milliseconds from the load's start.
 *
 * `[verifier] load loaded in 8420 ms: name installed 12-6130; content installed 6131-8390; page installed 8391-8420`
 */
export function loadLineOf (steps: LoadSteps, now: number, carried = NONE_CARRIED): string | undefined {
  if (steps.ended === undefined) return undefined
  const took = wholeMs(now - steps.startedAt)
  if (steps.ended === 'loaded' && took < QUIET_PAGE_LOAD_MS && steps.steps.every((step) => step.stage === 'page')) return undefined
  const groups: Array<{ stage: string, steps: string[] }> = []
  for (const step of steps.steps) {
    const last = groups.at(-1)
    if (last?.stage === step.stage) last.steps.push(stepWords(step, carried))
    else groups.push({ stage: step.stage, steps: [stepWords(step, carried)] })
  }
  const told = groups.map((group) => `${group.stage} ${group.steps.join(', ')}`)
  const folded = steps.folded ?? 0
  if (folded > 0) told.push(`${String(folded)} ${folded === 1 ? 'step' : 'steps'} folded away`)
  const head = `[verifier] load ${steps.ended} in ${String(took)} ms`
  const line = told.length === 0 ? head : `${head}: ${told.join('; ')}`
  return line.length > MAX_LOAD_LINE ? `${line.slice(0, MAX_LOAD_LINE - 1)}\u2026` : line
}

/** The host's own lines go to its error stream, as every `[verifier]` line does. */
const toLog = (line: string): void => { console.error(line) }

/**
 * Writes the line of `progress` once, when the load ends: now, if it already has. It stops watching then, so the changes that follow (each
 * chunk of a file the page asks for) cost nothing here. Never throws: the log is not the load.
 */
export function noteLoadEnd (progress: LoadProgress, write: (line: string) => void = toLog, now: () => number = Date.now, carried: () => ReadonlySet<string> = () => NONE_CARRIED): void {
  let off: (() => void) | undefined
  let noted = false
  const note = (): void => {
    if (noted) return
    try {
      const steps = progress.snapshot()
      if (steps.ended === undefined) return
      noted = true
      off?.()
      const line = loadLineOf(steps, now(), carried())
      if (line !== undefined) write(line)
    } catch (error) {
      noted = true
      off?.()
      console.error('[verifier] could not write the line of a load:', error)
    }
  }
  off = progress.onChange(note)
  note()
  // A load that had already ended was noted before there was anything to stop watching.
  if (noted) off()
}
