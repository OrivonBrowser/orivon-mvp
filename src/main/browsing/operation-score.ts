// The Web3 Score of the contract an operation calls, asked of every provider that is on for the confirmation of a
// signature or a payment leg (docs/architecture/web3-score-provider.md section Operation scores). The per-provider
// clients, their caches and the order of the providers are mixed-score-client.ts's; this is the contract to subject step
// and the wait.
import { NOT_RATED } from '../../trust/operation-mix.js'
import type { OperationMix } from '../../trust/operation-mix.js'
import { caip10For } from '../../trust/operation-subject.js'
import type { OperationTarget } from '../../trust/operation-subject.js'
import type { MixedScoreClient } from './mixed-score-client.js'

/** How long a confirmation waits for the providers before it reads "not rated"; the lookups carry on and answer the next ask. */
export const OPERATION_WAIT_MS = 1500

export interface OperationScoreDeps {
  readonly scores: Pick<MixedScoreClient, 'operationFor'>
  /** Overrides `OPERATION_WAIT_MS`; a test supplies its own. */
  readonly waitMs?: number
}

export interface OperationScoreLookup {
  /** What the providers say of the contract `target` names, `NOT_RATED` when this build has no subject for it, no provider answered in time or none is on. `origin` is the app the operation is for, so a routed app's lookup leaves through its route. Never throws. */
  readonly scoreOf: (target: OperationTarget, origin?: string) => Promise<OperationMix>
}

export function createOperationScore (deps: OperationScoreDeps): OperationScoreLookup {
  const waitMs = deps.waitMs ?? OPERATION_WAIT_MS
  return {
    async scoreOf (target, origin) {
      const id = caip10For(target)
      if (id === undefined) return NOT_RATED
      try {
        return await deps.scores.operationFor(id, waitMs, origin)
      } catch {
        return NOT_RATED
      }
    }
  }
}
