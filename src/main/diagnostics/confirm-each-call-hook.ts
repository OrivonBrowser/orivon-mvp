// How a report reads how the calls of a "confirm each call" group ended, without importing the standards folder: `src/main/standards/confirm-each-call/` fills the reader
// once, when the gate is installed. Before that, and in a unit test, nothing was asked. Counts by the standard's code and group and by one of four fixed words: a site, an
// address, a folder or a person's answer has no place in a report. The code and the group are stated only as a pair, and only for a standard the build defines: what an
// installed standard names is text its author chose.
import { isGroupId, isOfficialCode } from '../../broker/policy/standard-code.js'

/** How a call that reached the gate ended: the person said Allow, a yes given before was kept for it, the person's mode answered for an AI agent, or it was declined (a Not now, a way out, or the call ended first). */
export const CONFIRM_ENDINGS = ['allowed', 'remembered', 'by-mode', 'declined'] as const

export type ConfirmEnding = typeof CONFIRM_ENDINGS[number]

/** The standard and the group the calls were made to, and how many of them ended each way. */
export interface ConfirmCallCounts {
  readonly code: string
  readonly group: string
  readonly allowed: number
  readonly remembered: number
  readonly 'by-mode': number
  readonly declined: number
}

/** The word that stands for the code and the group of a standard the build does not define, and for every pair past `MOST_PAIRS` or `REPORTED_PAIRS`. */
export const OTHER = 'other'

/** The most pairs of a code and a group the gate keeps a count for in a run, besides the row of `OTHER`: a pair past it is counted under `OTHER`. */
export const MOST_PAIRS = 64

/** The most rows a report states: the pairs asked about most, and `OTHER` for the rest. */
export const REPORTED_PAIRS = 16

/**
 * `code` and `group` as a report may state them: as they are for a standard the build defines (a code with no definer, which only Orivon's own registry may define) under a group
 * of the shape the standards have, and both as `OTHER` for anything else, since the code and the group of an installed standard are words its author chose, and a group alone could name it.
 */
export function reportedPair (code: string, group: string): { readonly code: string, readonly group: string } {
  return isOfficialCode(code) && isGroupId(group) ? { code, group } : { code: OTHER, group: OTHER }
}

const NONE: readonly ConfirmCallCounts[] = []

let reader: () => readonly ConfirmCallCounts[] = () => NONE

export function setConfirmCallsReader (next: typeof reader): void {
  reader = next
}

/** The counts as of now, for the `browser` block of a report. It never throws: a report that cannot read them is still a report. */
export function confirmCallsReading (): readonly ConfirmCallCounts[] {
  try {
    return reader()
  } catch {
    return NONE
  }
}

const whole = (count: number): number => Number.isSafeInteger(count) && count > 0 ? count : 0

const plus = (a: number, b: number): number => Math.min(a + b, Number.MAX_SAFE_INTEGER)

const total = (entry: ConfirmCallCounts): number => plus(plus(entry.allowed, entry.remembered), plus(entry['by-mode'], entry.declined))

/**
 * The reading restated field by field: a pair is stated once, the pairs asked about most first and no more than `REPORTED_PAIRS` rows, the pairs past them summed into the row of `OTHER`, so no
 * count is dropped. A reader that knows more cannot put it in a report.
 */
export function confirmCallsStated (reading: readonly ConfirmCallCounts[]): readonly ConfirmCallCounts[] {
  const none = (code: string, group: string): ConfirmCallCounts => ({ code, group, allowed: 0, remembered: 0, 'by-mode': 0, declined: 0 })
  const add = (into: ConfirmCallCounts, entry: ConfirmCallCounts): ConfirmCallCounts => ({ ...into, allowed: plus(into.allowed, whole(entry.allowed)), remembered: plus(into.remembered, whole(entry.remembered)), 'by-mode': plus(into['by-mode'], whole(entry['by-mode'])), declined: plus(into.declined, whole(entry.declined)) })
  const pairs = new Map<string, ConfirmCallCounts>()
  for (const entry of reading) {
    const { code, group } = reportedPair(entry.code, entry.group)
    const key = `${code} ${group}`
    pairs.set(key, add(pairs.get(key) ?? none(code, group), entry))
  }
  const others = pairs.get(`${OTHER} ${OTHER}`)
  pairs.delete(`${OTHER} ${OTHER}`)
  const ranked = [...pairs.values()].sort((a, b) => total(b) - total(a))
  const rows = others === undefined ? ranked : [...ranked, others]
  if (rows.length <= REPORTED_PAIRS) return rows.sort((a, b) => total(b) - total(a))
  const folded = [...ranked.slice(REPORTED_PAIRS - 1), ...(others === undefined ? [] : [others])].reduce(add, none(OTHER, OTHER))
  return [...ranked.slice(0, REPORTED_PAIRS - 1), folded].sort((a, b) => total(b) - total(a))
}
