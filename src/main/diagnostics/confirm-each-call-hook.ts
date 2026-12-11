// How a report reads how the calls of a "confirm each call" group ended, without importing the standards folder: `src/main/standards/confirm-each-call/` fills the reader
// once, when the gate is installed. Before that, and in a unit test, nothing was asked. Counts by the standard's code and group and by one of four fixed words: a site, an
// address, a folder or a person's answer has no place in a report.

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

/** The word that stands for a code or a group no standard of the build defines under a shape the report may carry, and for every pair past `MOST_PAIRS`. */
export const OTHER = 'other'

/** The most pairs of a code and a group the gate keeps a count for in a run: a pair past it is counted under `OTHER`. */
export const MOST_PAIRS = 64

/** The most pairs a report states, the ones asked about most. */
export const REPORTED_PAIRS = 16

/** The shapes a standard's code and a group have in the standards the build defines: anything else is stated as `OTHER`. */
const CODE_SHAPE = /^[A-Z][A-Z0-9_]{0,63}$/
const GROUP_SHAPE = /^[a-z][a-z0-9-]{0,31}$/

/** `code` and `group` as a report may state them. */
export const reportedCode = (code: string): string => CODE_SHAPE.test(code) ? code : OTHER
export const reportedGroup = (group: string): string => GROUP_SHAPE.test(group) ? group : OTHER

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

/** The reading restated field by field, the pairs asked about most first and no more than `REPORTED_PAIRS`: a reader that knows more cannot put it in a report. */
export function confirmCallsStated (reading: readonly ConfirmCallCounts[]): readonly ConfirmCallCounts[] {
  const total = (entry: ConfirmCallCounts): number => whole(entry.allowed) + whole(entry.remembered) + whole(entry['by-mode']) + whole(entry.declined)
  return [...reading]
    .sort((a, b) => total(b) - total(a))
    .slice(0, REPORTED_PAIRS)
    .map((entry) => ({ code: reportedCode(entry.code), group: reportedGroup(entry.group), allowed: whole(entry.allowed), remembered: whole(entry.remembered), 'by-mode': whole(entry['by-mode']), declined: whole(entry.declined) }))
}
