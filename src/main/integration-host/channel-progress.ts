// What the channel does with the lines an integration says of a call it is answering: the pace one call is held to, and the sink a line goes to.
// A line the document sends is already cleaned and cut by its bridge; this only drops what is too many, and hands the rest to the load's step. No Electron.
import { PROGRESS_LINES_PER_SECOND } from '../../integrations/progress-line.js'
import type { LineSink } from '../../integrations/progress-line.js'

/** The lines of one call taken in a second: twice what the bridge sends, so that the edge of its window never costs an honest line. */
export const LINES_PER_SECOND = 2 * PROGRESS_LINES_PER_SECOND

/** The lines said of one call: where they go, when the ones taken in the last second were taken. */
export interface CallLines {
  readonly sink: LineSink | undefined
  readonly at: number[]
}

export const linesOf = (sink: LineSink | undefined): CallLines => ({ sink, at: [] })

/** Hands one line to the call's sink at `time`; a call nobody listens to and a flood are dropped, and a sink that throws is the browser's own fault and the integration's call goes on. */
export function passLine (lines: CallLines, time: number, detail: string, fraction: number | undefined): void {
  if (lines.sink === undefined) return
  while (lines.at.length > 0 && time - (lines.at[0] ?? time) >= 1000) lines.at.shift()
  if (lines.at.length >= LINES_PER_SECOND) return
  lines.at.push(time)
  try {
    lines.sink(detail, fraction)
  } catch {
    // The sink is the browser's own and its failure is not the integration's.
  }
}
