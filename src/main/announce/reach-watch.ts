// After an announce, looks at who can open the site once the node has run long enough to know, and tells the person once per reason when visitors cannot.
// A node that is still looking for relays to punch through says `checking`, and the watch keeps looking until it has a verdict or its tries are used.
// A node that says punching cannot work is sent back to listening on its port by whoever holds it; the watch then waits for the node to run again and
// tells the person only if the node, listening, is still not reached, with the steps that need a port it listens on.
// It waits on the node and the clock, never on the call that announced, and nothing it does fails that call.

import { punchFailureOf } from '../../protocols/ipfs-node/reach.js'
import type { NodeReach, PunchFailure, Reach, Unreachable } from '../../protocols/ipfs-node/reach.js'
import type { QuestionResult, QuestionSpec } from '../shell/question/question-spec.js'
import { unreachableSheet } from './reach-sheet.js'

/** How often a node that has not run long enough is looked at again, and how many times: the reach is told to the person once it is known. */
export const WATCH_EVERY_MS = 15_000
const WATCH_TRIES = 40
/** How long the notice may stay up before the watch lets go of it. */
const NOTICE_MS = 10 * 60_000

export interface ReachWatchDeps {
  /** Whether visitors have a way to reach this computer. */
  readonly hasWay: () => boolean
  /** Whether the node has run long enough for its peers' answers to count, and the port it listens on, for the notice. */
  readonly settled: () => boolean
  readonly port: () => number | undefined
  /** Asks the node whether it can be reached and what it says of punching a hole; undefined when it cannot say. */
  readonly reachNow: (caller: string, origin: string | undefined) => Promise<NodeReach | undefined>
  /** Who can open the sites, given the node's answer. */
  readonly reading: (answer: NodeReach) => Reach
  /** Records the reading for the report. */
  readonly record: (reading: Reach) => void
  readonly ask: (sender: number | undefined, spec: QuestionSpec, signal: AbortSignal) => Promise<QuestionResult>
  /** The node said punching cannot work: whoever holds it starts it again to listen on its port. True when that is under way, and `settled` then says false until the node has run again. Absent: false. */
  readonly fallBack?: (cause: PunchFailure) => boolean
  /** Whether the node was last started to listen on its port. False when absent. */
  readonly listens?: () => boolean
  /** Waits `ms`; the default is a timer that never keeps the process alive. */
  readonly sleep?: (ms: number) => Promise<void>
}

/** The watch: one at a time, and each reason told once in a run. */
export function createReachWatch (deps: ReachWatchDeps): (caller: string, origin: string | undefined) => Promise<void> {
  const told = new Set<Unreachable>()
  let watching = false
  const sleep = deps.sleep ?? (async (ms: number) => { await new Promise<void>((resolve) => { setTimeout(resolve, ms).unref() }) })

  /**
   * Tells the person why, once per reason. After a fall back to listening, the router's two readings of a node that listens on a port nothing forwards say
   * what the notice of the hole already would, so the hole's reason is the one told, and both are counted as told.
   */
  async function tell (reason: Unreachable, fellBackFor: PunchFailure | undefined, origin: string | undefined): Promise<void> {
    const same = fellBackFor !== undefined && (reason === 'no-port-mapping' || reason === 'router-not-public')
    const why = same ? fellBackFor : reason
    if (told.has(why)) return
    told.add(why)
    told.add(reason)
    await deps.ask(undefined, unreachableSheet(why, deps.port(), origin, fellBackFor !== undefined && deps.listens?.() === true), AbortSignal.timeout(NOTICE_MS)).catch(() => undefined)
  }

  return async (caller, origin) => {
    if (watching || !deps.hasWay()) return
    watching = true
    let pending: PunchFailure | undefined
    try {
      for (let attempt = 0; attempt < WATCH_TRIES; attempt++) {
        if (!deps.settled()) {
          await sleep(WATCH_EVERY_MS)
          continue
        }
        const answer = await deps.reachNow(caller, origin)
        if (answer === undefined) return
        const reading = deps.reading(answer)
        deps.record(reading)
        const cause = punchFailureOf(answer.punch)
        if (pending === undefined && cause !== undefined && deps.fallBack?.(cause) === true) {
          pending = cause
          await sleep(WATCH_EVERY_MS)
          continue
        }
        if (reading.reach === 'checking') {
          await sleep(WATCH_EVERY_MS)
          continue
        }
        if (reading.reach === 'unreachable') await tell(reading.reason, pending, origin)
        return
      }
    } finally {
      watching = false
    }
  }
}
