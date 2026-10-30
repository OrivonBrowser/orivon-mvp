// The checkpoint a test network's light client is started from, each time it starts or starts again. The host's config holds the one fetched when
// the host started; a test network's consensus server bootstraps only the checkpoint finalized last, so a client that starts or retries later
// asks main for a fresh one. It comes by the path the config's did (`fetchAgreedCheckpoint` over the network's beacon servers, then the release's
// checkpoint as the age bound), never another. Nothing is asked while test networks are off. No `electron` import: the request comes in.

import { CheckpointFetcher } from './checkpoint-fetch.js'
import { chooseTestnetCheckpoint, fetchTestnetCheckpoint, storedOf } from './testnet-config.js'
import { ETH_TEST_NETWORKS } from '../../protocols/verifier-host/protocol.js'
import type { EthTestNetwork } from '../../protocols/verifier-host/protocol.js'

/** A checkpoint fetched this recently is given again: the client of each route and a host that asks over and over do not each cost the servers an attempt. */
export const REUSE_MS = 5_000

/** After a failed attempt, none for this long (doubling to the longest), so a person who is offline is not asked of the servers at each retry of a client. */
export const FAILURE_WAIT = { firstMs: 10_000, maxMs: 60_000 } as const

export interface TestnetCheckpointDeps {
  /** Whether the person has test networks on, the light client is on, and this is not a test build that left the beacon servers unasked: nothing is asked of a server otherwise. */
  readonly enabled: () => boolean
  /** Asks a beacon server for a JSON answer. */
  readonly get: (url: string) => Promise<unknown>
  readonly now?: () => number
}

export interface TestnetCheckpoints {
  /** The root of a checkpoint the network's client may start from, or undefined when there is none to give (it is off, the servers could not be asked, or no checkpoint passed the checks). Never rejects. */
  readonly fresh: (network: EthTestNetwork) => Promise<string | undefined>
}

export function createTestnetCheckpoints (deps: TestnetCheckpointDeps): TestnetCheckpoints {
  const now = deps.now ?? Date.now
  const fetchers = new Map(ETH_TEST_NETWORKS.map((network) => [network, new CheckpointFetcher({
    run: async () => {
      const outcome = await fetchTestnetCheckpoint(network, deps.get, Math.floor(now() / 1000))
      // One line for each attempt that reached the servers, so a report says whether a retry began from a new checkpoint.
      if (outcome.ok) console.log(`[verifier] fetched a checkpoint for the ${network} light client (${outcome.checkpoint.root.slice(0, 12)}, slot ${String(outcome.checkpoint.slot)})`)
      else console.error(`[verifier] could not fetch a checkpoint for the ${network} light client: ${outcome.problem}; it starts from the one it has`)
      return outcome
    },
    now,
    backoff: FAILURE_WAIT
  })]))
  const given = new Map<EthTestNetwork, { readonly root: string, readonly at: number }>()
  return {
    async fresh (network) {
      if (!deps.enabled()) return undefined
      const recent = given.get(network)
      if (recent !== undefined && now() - recent.at < REUSE_MS) return recent.root
      const outcome = await fetchers.get(network)?.renew()
      if (outcome?.ok !== true || !deps.enabled()) return undefined
      const nowSeconds = Math.floor(now() / 1000)
      const choice = chooseTestnetCheckpoint(network, storedOf(outcome.checkpoint), nowSeconds)
      if (!choice.ok) return undefined
      given.set(network, { root: choice.checkpoint.root, at: now() })
      return choice.checkpoint.root
    }
  }
}
