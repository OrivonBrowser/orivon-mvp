// The test networks' part of the host's config, built each time the host starts while the person has them on (`developer.ethTestnets`): for each
// network, the light client over its own servers and the newest checkpoint at hand, or why it has none. The release's checkpoint is the fallback and
// the age bound: a test network's consensus server bootstraps only a checkpoint finalized minutes ago, so when `get` is given the beacon servers
// are asked for an agreed one first, as mainnet's renewal does. No `electron` import: the request comes in.

import hoodiShipped from './hoodi-checkpoint.json'
import sepoliaShipped from './sepolia-checkpoint.json'
import { chooseCheckpoint, MAX_CHECKPOINT_AGE_SECONDS } from './checkpoint.js'
import type { CheckpointChoice, StoredCheckpoint } from './checkpoint.js'
import { fetchAgreedCheckpoint } from './checkpoint-fetch.js'
import type { FetchedCheckpoint, FetchOutcome } from './checkpoint-fetch.js'
import { TESTNET_ENDPOINTS } from './endpoints.js'
import type { EthTestSeam } from './test-seam.js'
import { CHAIN_PARAMS } from '../../protocols/verifier-host/chain-params.js'
import { ETH_TEST_NETWORKS } from '../../protocols/verifier-host/protocol.js'
import type { EthTestNetwork, HostConfig, LightClientConfig } from '../../protocols/verifier-host/protocol.js'

type Shipped = Readonly<Record<EthTestNetwork, { readonly root: string, readonly timestamp: number }>>
const SHIPPED: Shipped = { sepolia: sepoliaShipped, hoodi: hoodiShipped }

const days = (seconds: number): string => `${String(Math.round(seconds / 86_400))} days`

export interface TestnetInputs {
  /** Whether the Ethereum light client is switched off, by the environment or the person: no network can then be read. */
  readonly switchedOff: boolean
  readonly seam: EthTestSeam | undefined
  readonly nowSeconds: number
  /** The checkpoints the release ships; a test may name others. */
  readonly shipped?: Shipped
  /** Asks a beacon server for a JSON answer; absent in a test build, which asks no server. */
  readonly get?: (url: string) => Promise<unknown>
}

/** How long the beacon servers are given: the host's start waits for it, and a network that cannot be asked starts from the release's checkpoint. */
const FETCH_DEADLINE_MS = 10_000

/** One attempt to fetch the checkpoint a test network's beacon servers agree on, by the rule mainnet's renewal follows. */
export async function fetchTestnetCheckpoint (network: EthTestNetwork, get: NonNullable<TestnetInputs['get']>, nowSeconds: number): Promise<FetchOutcome> {
  const { checkpointBeaconApis, consensusRpc } = TESTNET_ENDPOINTS[network]
  return await fetchAgreedCheckpoint(get, checkpointBeaconApis, consensusRpc, nowSeconds, { chain: CHAIN_PARAMS[network], deadlineMs: FETCH_DEADLINE_MS })
}

export const storedOf = ({ root, timestamp, servers }: FetchedCheckpoint): StoredCheckpoint => ({ root, timestamp, fetchedFrom: servers })

async function freshCheckpoint (network: EthTestNetwork, get: NonNullable<TestnetInputs['get']>, nowSeconds: number): Promise<StoredCheckpoint | undefined> {
  try {
    const outcome = await fetchTestnetCheckpoint(network, get, nowSeconds)
    return outcome.ok ? storedOf(outcome.checkpoint) : undefined
  } catch {
    return undefined
  }
}

/** The checkpoint a network's client may start from: the newest of the release's and `fetched`, none past the age a checkpoint may be. */
export function chooseTestnetCheckpoint (network: EthTestNetwork, fetched: StoredCheckpoint | undefined, nowSeconds: number, shipped: Shipped = SHIPPED): CheckpointChoice {
  const { root, timestamp } = shipped[network]
  return chooseCheckpoint({ root, timestamp }, fetched, nowSeconds)
}

export async function ethTestnetsConfig ({ switchedOff, seam, nowSeconds, shipped = SHIPPED, get }: TestnetInputs): Promise<NonNullable<HostConfig['ethTestnets']>> {
  const clients: Partial<Record<EthTestNetwork, LightClientConfig>> = {}
  const off: Partial<Record<EthTestNetwork, string>> = {}
  const fetched = switchedOff || get === undefined
    ? {}
    : Object.fromEntries(await Promise.all(ETH_TEST_NETWORKS.map(async (network) => [network, await freshCheckpoint(network, get, nowSeconds)] as const)))
  for (const network of ETH_TEST_NETWORKS) {
    if (switchedOff) {
      off[network] = 'Helios, the Ethereum light client, is switched off, so no test network can be read'
      continue
    }
    const choice = chooseTestnetCheckpoint(network, (fetched as Partial<Record<EthTestNetwork, StoredCheckpoint>>)[network], nowSeconds, shipped)
    if (choice.ok) {
      const { executionRpcs, consensusRpc } = TESTNET_ENDPOINTS[network]
      clients[network] = { executionRpcs: [...executionRpcs], consensusRpc, checkpoint: choice.checkpoint.root, network }
    } else if (choice.problem === 'clock-behind') {
      off[network] = `this computer's clock is behind the ${network} checkpoint this release ships, so its age cannot be judged; setting the clock right lets ${network} start`
    } else {
      off[network] = `the ${network} checkpoint this release ships is ${days(choice.ageSeconds)} old, past the ${days(MAX_CHECKPOINT_AGE_SECONDS)} a checkpoint may be; installing a newer release brings a recent one${get === undefined ? '' : ', and a fresh one could not be fetched from the network\'s beacon servers'}`
    }
  }
  return { clients, ...(Object.keys(off).length > 0 && { off }), ...(seam?.testnetRpcs !== undefined && { fixtureRpcs: seam.testnetRpcs }) }
}
