// After an announce, looks at who can open the site once the node has run long enough to know, and tells the person once per reason when visitors cannot.
// It waits on the node and the clock, never on the call that announced, and nothing it does fails that call.

import type { Reach, Unreachable } from '../../protocols/ipfs-node/reach.js'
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
  /** Asks the node whether it can be reached; undefined when it cannot say. */
  readonly reachableNow: (caller: string, origin: string | undefined) => Promise<boolean | undefined>
  /** Who can open the sites, given the node's answer. */
  readonly reading: (reachable: boolean) => Reach
  /** Records the reading for the report. */
  readonly record: (reading: Reach) => void
  readonly ask: (sender: number | undefined, spec: QuestionSpec, signal: AbortSignal) => Promise<QuestionResult>
  /** Waits `ms`; the default is a timer that never keeps the process alive. */
  readonly sleep?: (ms: number) => Promise<void>
}

/** The watch: one at a time, and each reason told once in a run. */
export function createReachWatch (deps: ReachWatchDeps): (caller: string, origin: string | undefined) => Promise<void> {
  const told = new Set<Unreachable>()
  let watching = false
  const sleep = deps.sleep ?? (async (ms: number) => { await new Promise<void>((resolve) => { setTimeout(resolve, ms).unref() }) })

  return async (caller, origin) => {
    if (watching || !deps.hasWay()) return
    watching = true
    try {
      for (let attempt = 0; attempt < WATCH_TRIES; attempt++) {
        if (!deps.settled()) {
          await sleep(WATCH_EVERY_MS)
          continue
        }
        const reachable = await deps.reachableNow(caller, origin)
        if (reachable === undefined) return
        const reading = deps.reading(reachable)
        deps.record(reading)
        if (reading.reach === 'unreachable' && !told.has(reading.reason)) {
          told.add(reading.reason)
          await deps.ask(undefined, unreachableSheet(reading.reason, deps.port(), origin), AbortSignal.timeout(NOTICE_MS)).catch(() => undefined)
        }
        return
      }
    } finally {
      watching = false
    }
  }
}
