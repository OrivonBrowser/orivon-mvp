// The page's wait for an earlier node the browser cannot lend yet (`import-offered.ts` answers `waiting`). The node starts on this storage only when the import has an
// answer of its own: the earlier node was carried (`imported`), there is none (`none`), or the import itself could not go on (`failed`, which the browser was told). While
// the browser says "not ready" the page asks again, slowly and for as long as it runs, and says on the integration's condition that it waits.
import { importOffered } from './import-offered.js'
import type { ImportDeps, ImportOutcome } from './import-offered.js'

/** The condition the page reports under while it waits, and the words the person reads. */
export const WAITING_CONDITION = 'earlier-node'
export const WAITING_CONDITION_WORDS = 'Waiting to carry the earlier node'

/** The first pause between two asks, doubled at each ask up to the longest. */
export const FIRST_ASK_MS = 500
export const LONGEST_ASK_MS = 15_000

export interface WaitDeps extends ImportDeps {
  /** Resolves after `ms`. */
  readonly sleep: (ms: number) => Promise<void>
  /** What the person reads of how the node stands: `words` to report under `id`, none to clear it. */
  readonly condition: (id: string, words?: string) => void
}

/** The import's answer once it is anything but `waiting`. The condition is cleared when it returns or throws. */
export async function importWhenReady (deps: WaitDeps): Promise<Exclude<ImportOutcome, 'waiting'>> {
  let pause = FIRST_ASK_MS
  let waited = false
  try {
    for (;;) {
      const outcome = await importOffered(deps)
      if (outcome !== 'waiting') return outcome
      if (!waited) {
        waited = true
        deps.condition(WAITING_CONDITION, WAITING_CONDITION_WORDS)
      }
      await deps.sleep(pause)
      pause = Math.min(pause * 2, LONGEST_ASK_MS)
    }
  } finally {
    if (waited) deps.condition(WAITING_CONDITION)
  }
}
