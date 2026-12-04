// The page's wait for an earlier node the browser cannot lend yet (`import-offered.ts` answers `waiting`). The node starts on this storage only when the import has an
// answer that leaves no earlier node owed: the earlier node was carried (`imported`) or there is none (`none`). While the browser says "not ready" the page asks again
// (`askUntilAnswered`: slowly, for as long as it runs), and says on the integration's condition that it waits. A carry that `failed` (the copy did not finish, the browser
// could not be told, the storage held something else) leaves the node down, with the condition saying so and why: a node started over the empty storage would make an
// identity of its own, and the earlier one, its pins with it, could then never be carried in. The next start asks the browser again, which still lends the earlier files.
import { askUntilAnswered, carryFailedWords } from '../../../integrations/offer-wait.js'
import type { CarryEnd, CarryFailure } from '../../../integrations/offer-wait.js'
import { importOffered } from './import-offered.js'
import type { ImportDeps } from './import-offered.js'

/** The condition the page reports under while it waits or when the carry failed, and the words the person reads while it waits. */
export const WAITING_CONDITION = 'earlier-node'
export const WAITING_CONDITION_WORDS = 'Waiting to carry the earlier node'

export interface WaitDeps extends ImportDeps {
  /** Resolves after `ms`. */
  readonly sleep: (ms: number) => Promise<void>
  /** What the person reads of how the node stands: `words` to report under `id`, none to clear it. */
  readonly condition: (id: string, words?: string) => void
}

/**
 * How the carry ended, once the browser has an answer of its own. The waiting condition is cleared when the wait is over, and a `failed` end reports `carryFailedWords`
 * under the same condition. A look that throws is a failure too, never a reason to start the node.
 */
export async function importWhenReady (deps: WaitDeps): Promise<CarryEnd> {
  let why: CarryFailure = 'carry-error'
  let end: CarryEnd
  try {
    end = await askUntilAnswered({
      ask: async () => await importOffered({ ...deps, onFailure: (reason) => { why = reason } }),
      sleep: deps.sleep,
      waiting: (on) => { deps.condition(WAITING_CONDITION, on ? WAITING_CONDITION_WORDS : undefined) }
    })
  } catch {
    end = 'failed'
  }
  if (end === 'failed') deps.condition(WAITING_CONDITION, carryFailedWords(why))
  return end
}
