// The Web3 Score of the contract an operation calls, for the confirmation of a signature or a payment leg
// (docs/architecture/web3-score-provider.md section Operation scores). The providers, their caches and their order are
// mixed-score-client.ts's; this turns the contract into its subject and bounds the wait.
import { NOT_RATED } from '../../trust/operation-mix.js'
import type { OperationMix } from '../../trust/operation-mix.js'
import { caip10For } from '../../trust/operation-subject.js'
import type { OperationTarget } from '../../trust/operation-subject.js'
import type { CopyReader } from './contract-copy-read.js'
import type { MixedScoreClient } from './mixed-score-client.js'

/** How long a confirmation waits for the providers before it reads "not rated"; the lookups carry on and answer the next ask. */
export const OPERATION_WAIT_MS = 1500

export interface OperationScoreDeps {
  readonly scores: Pick<MixedScoreClient, 'operationFor'>
  /** Overrides `OPERATION_WAIT_MS`; a test supplies its own. */
  readonly waitMs?: number
  /** Reads the identifier of a copy of the contract's code, for a provider that has no entry for its address. Left out, an operation is looked up by its address alone. */
  readonly copyOf?: CopyReader
}

export interface OperationScoreLookup {
  /** What the providers say of the contract `target` names, by its address and, for a provider with no entry there, by its code (`mixed-score-client.ts`), `NOT_RATED` when this build has no subject for it, no provider answered in time or none is on. `origin` is the app the operation is for, so a routed app's lookup leaves through its route. Never throws. */
  readonly scoreOf: (target: OperationTarget, origin?: string) => Promise<OperationMix>
}

export function createOperationScore (deps: OperationScoreDeps): OperationScoreLookup {
  const waitMs = deps.waitMs ?? OPERATION_WAIT_MS
  return {
    async scoreOf (target, origin) {
      const id = caip10For(target)
      if (id === undefined) return NOT_RATED
      const { copyOf } = deps
      try {
        return copyOf === undefined ? await deps.scores.operationFor(id, waitMs, origin) : await deps.scores.operationFor(id, waitMs, origin, async () => await copyOf(target, origin))
      } catch {
        return NOT_RATED
      }
    }
  }
}
