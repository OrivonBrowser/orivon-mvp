// The one line an integration says of what a call is doing, and the rules every hop applies to it. Pure: the preload bridge cuts and
// paces what the page says, the channel in main refuses what does not hold, and the host's own step list cleans it once more.

/** The most characters of a line: what the loading screen keeps of a step's detail. */
export const MAX_PROGRESS_LINE = 100
/** The most lines the bridge sends for one call in a second; the latest line waits for the next free moment. */
export const PROGRESS_LINES_PER_SECOND = 4
/** Where a line goes: the step of the load the call serves. Never throws. */
export type LineSink = (detail: string, fraction?: number) => void

/** Control, format (direction overrides, joiners) and unpaired surrogate characters: text a person is shown carries none. */
const UNSHOWABLE = /[\p{Cc}\p{Cf}\p{Cs}]/gu
/** More than a line can keep, so cleaning a huge string costs the same as cleaning a long one. */
const MOST_READ = 4096

/** `text` as one line of plain text: unshowable characters gone (a whitespace one becomes a space), whitespace collapsed, cut to `MAX_PROGRESS_LINE` with an ellipsis. Undefined for what is not text or is empty once cleaned. */
export function progressLineOf (text: unknown): string | undefined {
  if (typeof text !== 'string') return undefined
  const plain = text.slice(0, MOST_READ).replace(UNSHOWABLE, (char) => /\s/u.test(char) ? ' ' : '').replace(/\s+/gu, ' ').trim()
  if (plain === '') return undefined
  if (plain.length <= MAX_PROGRESS_LINE) return plain
  const cut = plain.slice(0, MAX_PROGRESS_LINE - 1)
  return `${(/[\ud800-\udbff]$/.test(cut) ? cut.slice(0, -1) : cut).trimEnd()}…`
}

/** Whether `text` is a line as `progressLineOf` leaves one: what the channel accepts from a host, which cleaned it already. */
export const isProgressLine = (text: unknown): text is string => typeof text === 'string' && progressLineOf(text) === text

/** How far along the call is: a finite number from 0 to 1, or nothing. */
export const progressFractionOf = (value: unknown): number | undefined => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1 ? value : undefined
