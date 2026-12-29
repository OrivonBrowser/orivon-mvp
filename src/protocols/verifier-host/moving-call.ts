// The one rule for a call whose content is still arriving, of every kind that loads a mount (the mount of a source that
// runs as a page, the mount and the reads of the row of an address scheme): a call has a fixed time, and slow content can
// need more than one. While lines of it still arrive they move the mount's deadline, and a call that runs out of its time
// is made again: whoever answers keeps what it verified for the partition, so the next call goes on from there. A mount
// ends at its own limit (`serve/mount-deadline.ts`), through the signal; a read is bounded by `limitMs` and by the request
// that asks for it.

import type { StepReport } from '../resolution/progress.js'
import { currentMount } from './mount-progress.js'

/** A line this long after its call began says content is arriving: the ones said as a call starts, and replays of what is already held, come before. */
export const ARRIVING_AFTER_MS = 2_000
/** How much before its time a call may end and still be one that ran out of it. */
const EARLY_MS = 1_000

export interface MovingCall {
  /** Makes the call; `report` takes its lines. */
  readonly call: (report: StepReport | undefined) => Promise<unknown>
  /** The longest one call takes. A call that fails sooner failed for another reason and is not made again. */
  readonly callMs: number
  /** The mount's own limit, or the request a read is for. */
  readonly signal: AbortSignal | undefined
  /** For a call no mount deadline bounds (a read): the most its calls take together. A call that could end past it is not made, whatever still arrives. */
  readonly limitMs?: number
  /** The step the mount shows. A call made again reports only what arrives, so the step keeps what it last showed. */
  readonly report: StepReport | undefined
}

/** A mount with no deadline to move, or that no page can show (no `report`: a re-prove, a fixed load), is asked for no lines and made once, as is a call that says nothing. */
export async function askedWhileArriving ({ call, callMs, signal, report, limitMs }: MovingCall): Promise<unknown> {
  const watch = currentMount()
  if ((watch === undefined && limitMs === undefined) || report === undefined) return await call(report)
  const lastStart = limitMs === undefined ? Number.POSITIVE_INFINITY : Date.now() + limitMs - callMs
  for (let again = false; ; again = true) {
    const asked = Date.now()
    let arriving = false
    try {
      return await call((detail, fraction) => {
        const late = Date.now() - asked >= ARRIVING_AFTER_MS
        if (late) {
          arriving = true
          watch?.received()
        }
        if (late || !again) report(detail, fraction)
      })
    } catch (error) {
      if (!arriving || signal?.aborted === true || Date.now() - asked < callMs - EARLY_MS || Date.now() > lastStart) throw error
    }
  }
}
