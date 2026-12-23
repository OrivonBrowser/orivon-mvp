// A node whose store cannot be opened (cut short by a power cut, on a full or
// read-only disk, held by another program) still has to serve: what it keeps is
// only a cache. It is run again, the store made again, and failing that run with
// none.

import type { NodeStore } from './kind.js'

/** How long a store that is there but cannot be used is waited for before each further run: a program that holds it lets go in seconds. */
export const HELD_WAITS_MS: readonly number[] = [1_000, 3_000]

/** How one run of the node ended: its exit code and the last lines it wrote. */
export interface RunEnd {
  readonly code: number
  readonly lines: readonly string[]
}

export interface RunOverStore {
  readonly args: readonly string[]
  /** Absent for a node with nothing to recover: it runs once. */
  readonly store: (Omit<NodeStore, 'remove' | 'unfit'> & { readonly remove: () => Promise<void> }) | undefined
  readonly run: (args: readonly string[]) => Promise<RunEnd>
  /** Readies the data directory again before a further run. */
  readonly prepare: () => Promise<void>
  readonly stopped: () => boolean
  readonly wait: (ms: number) => Promise<void>
  readonly log: (line: string) => void
}

/** Runs the node until it ends for a reason its store does not explain, or there is nothing left to try. */
export async function runOverStore (deps: RunOverStore): Promise<RunEnd> {
  const waits = [...HELD_WAITS_MS]
  let args = deps.args
  let removed = false
  let without = false
  for (;;) {
    const end = await deps.run(args)
    const failure = end.code === 0 || deps.stopped() ? undefined : deps.store?.failureOf(end.lines)
    if (deps.store === undefined || failure === undefined) return end
    const wait = failure === 'unusable' && !removed ? waits.shift() : undefined
    if (wait !== undefined) {
      deps.log(`the node could not use its store; trying again in ${String(wait)} ms`)
      await deps.wait(wait)
    } else if (!removed) {
      removed = true
      deps.log(`the node's store is ${failure}; removing it, since it holds only copies of what the network has`)
      try {
        await deps.store.remove()
      } catch (error) {
        deps.log(`the node's store could not be removed: ${error instanceof Error ? error.message : String(error)}`)
        // What cannot be removed cannot be made again: there is nothing to run it over.
        without = true
        args = deps.store.withoutStore(args)
      }
    } else if (!without) {
      without = true
      args = deps.store.withoutStore(args)
      deps.log('the node cannot keep a store on this disk (is it full or read-only?); running without one')
    } else {
      return end
    }
    if (deps.stopped()) return end
    try {
      await deps.prepare()
    } catch (error) {
      deps.log(`could not prepare the data directory again: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
}
