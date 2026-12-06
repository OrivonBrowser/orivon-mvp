// The checkpoint Gnosis Chain's light client starts from. The release ships none: a Gnosis checkpoint is past the age it may be (ten hours,
// chain-params.ts) before anyone installs the release, so each start fetches one by the rule mainnet's renewal and the test networks follow
// (`fetchAgreedCheckpoint`). Which servers are asked depends on whether the person named a consensus server of their own. None named: Orivon's
// two beacon servers must give the same finalized head, and the block at the first slot of the newest finalized epoch must be one the first
// will bootstrap from. One named: it alone is asked, for the finalized head, the block's root and the bootstrap, and no request goes to
// Orivon's servers; when it cannot give a checkpoint there is none, since nothing else may stand in for the server the person chose. A root
// that is past its age is never started from; the next ask fetches another. No `electron` import: the request and the clock come in.

import { CHAIN_PARAMS } from '../../protocols/verifier-host/chain-params.js'
import { chooseRunTimeCheckpoint } from './checkpoint.js'
import { CheckpointFetcher, fetchAgreedCheckpoint } from './checkpoint-fetch.js'
import type { FetchOutcome } from './checkpoint-fetch.js'
import { GNOSIS_ENDPOINTS } from './endpoints.js'

/** How long the beacon servers are given: a client waits for the answer as it starts. */
const FETCH_DEADLINE_MS = 10_000

/** A checkpoint fetched this recently is given again: the client of each route and a host that asks over and over do not each cost the servers an attempt. */
export const REUSE_MS = 5_000

/** After a failed attempt, none for this long (doubling to the longest), so a person who is offline is not asked of the servers at each retry of a client. */
export const FAILURE_WAIT = { firstMs: 10_000, maxMs: 60_000 } as const

/** One attempt to fetch a checkpoint: from Orivon's two beacon servers, which must agree, or from `ownConsensusRpc` alone when the person named one, and then from no other server. */
export async function fetchGnosisCheckpoint (get: (url: string) => Promise<unknown>, nowSeconds: number, ownConsensusRpc?: string): Promise<FetchOutcome> {
  const options = { chain: CHAIN_PARAMS.gnosis, deadlineMs: FETCH_DEADLINE_MS }
  if (ownConsensusRpc !== undefined) return await fetchAgreedCheckpoint(get, [ownConsensusRpc], ownConsensusRpc, nowSeconds, { ...options, minServers: 1 })
  return await fetchAgreedCheckpoint(get, GNOSIS_ENDPOINTS.checkpointBeaconApis, GNOSIS_ENDPOINTS.consensusRpc, nowSeconds, options)
}

export interface GnosisCheckpointDeps {
  /** Whether the light client is on and something needs Gnosis: nothing is asked of a server otherwise. */
  readonly enabled: () => boolean
  /** Asks a beacon server for a JSON answer. */
  readonly get: (url: string) => Promise<unknown>
  /** The beacon server the person named, read at each ask because it can change; absent, or undefined, when they named none, and then Orivon's two are asked. */
  readonly consensusRpc?: () => string | undefined
  readonly now?: () => number
}

export interface GnosisCheckpoints {
  /** The root of a checkpoint the client may start from, or undefined when there is none to give (it is off, the servers could not be asked, or what they gave failed a check). Never rejects. */
  readonly fresh: () => Promise<string | undefined>
}

export function createGnosisCheckpoints (deps: GnosisCheckpointDeps): GnosisCheckpoints {
  const now = deps.now ?? Date.now
  /** An empty address is none named: the setting's empty value means Orivon's servers. */
  const named = (): string | undefined => {
    const address = deps.consensusRpc?.()
    return address === '' ? undefined : address
  }
  const fetcher = new CheckpointFetcher({
    run: async () => {
      const own = named()
      const outcome = await fetchGnosisCheckpoint(deps.get, Math.floor(now() / 1000), own)
      const from = own === undefined ? 'the default servers' : 'the consensus server the person named'
      if (outcome.ok) console.log(`[verifier] fetched a checkpoint for the Gnosis light client from ${from} (${outcome.checkpoint.root.slice(0, 12)}, slot ${String(outcome.checkpoint.slot)})`)
      else console.error(`[verifier] could not fetch a checkpoint for the Gnosis light client from ${from}: ${outcome.problem}`)
      return outcome
    },
    now,
    backoff: FAILURE_WAIT
  })
  let given: { readonly root: string, readonly at: number } | undefined
  /** The server of the person's the last ask went to; `own` undefined when it went to Orivon's. */
  let asked: { readonly own: string | undefined } | undefined
  return {
    async fresh () {
      if (!deps.enabled()) return undefined
      const own = named()
      // Other servers may serve what the last ones did not, and their failures are not these ones'.
      if (asked !== undefined && asked.own !== own) {
        given = undefined
        fetcher.reset()
      }
      asked = { own }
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
