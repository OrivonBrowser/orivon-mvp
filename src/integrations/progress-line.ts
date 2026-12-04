// What a line an integration says of what a call is doing is held to between the page that says it and the step that shows it. The cleaning
// is `lineOf` of src/protocols/resolution/progress.ts, the one rule every hop applies; this file holds what only the transport adds.
import { MAX_STEP_DETAIL, lineOf } from '../protocols/resolution/progress.js'

/** The most lines the bridge sends for one call in a second; the latest line waits for the next free moment. */
export const PROGRESS_LINES_PER_SECOND = 4
/** Where a line goes: the step of the load the call serves. Never throws. */
export type LineSink = (detail: string, fraction?: number) => void

/** Whether `text` is a line as `lineOf` leaves one: what the channel accepts from a host, which cleaned it already. */
export const isProgressLine = (text: unknown): text is string => typeof text === 'string' && lineOf(text, MAX_STEP_DETAIL) === text

/** The most characters of a provider's name before the words of its line: the rest of the line is what the provider said. */
export const NESTED_NAME_CHARS = 32

/**
 * The sink for the lines of a provider that answers a call made inside the call `sink`'s step serves. The step is the outer call's, so each line is shown under the provider's own
 * name (`<name>: <line>`, cut to a line) and never as the outer provider's words, and it says nothing of how far along the step is, which only the outer call's own provider knows.
 * A provider whose name is no text once cleaned is never heard: a line with no name would be read as the step's own.
 */
export function nestedLines (sink: LineSink, name: string): LineSink {
  const by = lineOf(name, NESTED_NAME_CHARS)
  return (detail) => {
    if (by === undefined) return
    const said = lineOf(detail, MAX_STEP_DETAIL)
    if (said === undefined) return
    const line = lineOf(`${by}: ${said}`, MAX_STEP_DETAIL)
    if (line !== undefined) sink(line)
  }
}
