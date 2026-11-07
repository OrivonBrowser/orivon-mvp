// What a line an integration says of what a call is doing is held to between the page that says it and the step that shows it. The cleaning
// is `lineOf` of src/protocols/resolution/progress.ts, the one rule every hop applies; this file holds what only the transport adds.
import { MAX_STEP_DETAIL, lineOf } from '../protocols/resolution/progress.js'

/** The most lines the bridge sends for one call in a second; the latest line waits for the next free moment. */
export const PROGRESS_LINES_PER_SECOND = 4
/** Where a line goes: the step of the load the call serves. Never throws. */
export type LineSink = (detail: string, fraction?: number) => void

/** Whether `text` is a line as `lineOf` leaves one: what the channel accepts from a host, which cleaned it already. */
export const isProgressLine = (text: unknown): text is string => typeof text === 'string' && lineOf(text, MAX_STEP_DETAIL) === text
