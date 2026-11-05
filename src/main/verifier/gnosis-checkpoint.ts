// The checkpoint Gnosis Chain's light client starts from. The release ships none: a Gnosis checkpoint is past the age it may be (ten hours,
// chain-params.ts) before anyone installs the release, so each start fetches one by the rule mainnet's renewal and the test networks follow
// (`fetchAgreedCheckpoint`): Orivon's two beacon servers must give the same finalized head, and the block at the first slot of the newest
// finalized epoch must be one the client's consensus server (the person's own, when they named one) will bootstrap from. A root that is
// past its age is never started from; the next ask fetches another. No `electron` import: the request and the clock come in.

import { CHAIN_PARAMS } from '../../protocols/verifier-host/chain-params.js'
import { chooseRunTimeCheckpoint } from './checkpoint.js'
import { CheckpointFetcher, fetchAgreedCheckpoint } from './checkpoint-fetch.js'
import type { FetchOutcome } from './checkpoint-fetch.js'
import { GNOSIS_ENDPOINTS } from './endpoints.js'
import { FAILURE_WAIT, REUSE_MS } from './testnet-checkpoints.js'

/** How long the beacon servers are given: a client waits for the answer as it starts. */
const FETCH_DEADLINE_MS = 10_000

/** One attempt to fetch the checkpoint Orivon's two beacon servers agree on; `consensusRpc` is the server the client bootstraps from, which vouches for the block as a third voice when it is the person's own. */
export async function fetchGnosisCheckpoint (get: (url: string) => Promise<unknown>, nowSeconds: number, consensusRpc: string = GNOSIS_ENDPOINTS.consensusRpc): Promise<FetchOutcome> {
  return await fetchAgreedCheckpoint(get, GNOSIS_ENDPOINTS.checkpointBeaconApis, consensusRpc, nowSeconds, { chain: CHAIN_PARAMS.gnosis, deadlineMs: FETCH_DEADLINE_MS })
}

export interface GnosisCheckpointDeps {
  /** Whether the light client is on and something needs Gnosis: nothing is asked of a server otherwise. */
  readonly enabled: () => boolean
  /** Asks a beacon server for a JSON answer. */
  readonly get: (url: string) => Promise<unknown>
  /** The beacon server the client bootstraps from, when the person named their own. Absent: Orivon's. */
  readonly consensusRpc?: () => string
  readonly now?: () => number
}

export interface GnosisCheckpoints {
  /** The root of a checkpoint the client may start from, or undefined when there is none to give (it is off, the servers could not be asked, or what they gave failed a check). Never rejects. */
  readonly fresh: () => Promise<string | undefined>
}

export function createGnosisCheckpoints (deps: GnosisCheckpointDeps): GnosisCheckpoints {
  const now = deps.now ?? Date.now
  const consensusRpc = (): string => deps.consensusRpc?.() ?? GNOSIS_ENDPOINTS.consensusRpc
  const fetcher = new CheckpointFetcher({
    run: async () => {
      const outcome = await fetchGnosisCheckpoint(deps.get, Math.floor(now() / 1000), consensusRpc())
      if (outcome.ok) console.log(`[verifier] fetched a checkpoint for the Gnosis light client (${outcome.checkpoint.root.slice(0, 12)}, slot ${String(outcome.checkpoint.slot)})`)
      else console.error(`[verifier] could not fetch a checkpoint for the Gnosis light client: ${outcome.problem}`)
      return outcome
    },
    now,
    backoff: FAILURE_WAIT
  })
  let given: { readonly root: string, readonly at: number } | undefined
  /** The server the last ask bootstrapped from. */
  let asked: string | undefined
  return {
    async fresh () {
      if (!deps.enabled()) return undefined
      const from = consensusRpc()
      // Another bootstrap server may serve what the last one did not, and its failures are not this one's.
      if (asked !== undefined && asked !== from) {
        given = undefined
        fetcher.reset()
      }
      asked = from
      if (given !== undefined && now() - given.at < REUSE_MS) return given.root
      const outcome = await fetcher.renew()
      if (!outcome.ok || !deps.enabled()) return undefined
      const { root, timestamp, servers } = outcome.checkpoint
      const choice = chooseRunTimeCheckpoint({ root, timestamp, fetchedFrom: servers }, Math.floor(now() / 1000), CHAIN_PARAMS.gnosis.maxCheckpointAgeSeconds)
      if (!choice.ok) return undefined
      given = { root: choice.checkpoint.root, at: now() }
      return given.root
    }
  }
}
