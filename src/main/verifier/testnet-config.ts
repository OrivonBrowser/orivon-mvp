// The test networks' part of the host's config, built each time the host starts while the person has them on (`developer.ethTestnets`): for each
// network, the light client over its own servers and the checkpoint the release ships, or why it has none. A checkpoint is never fetched at run time
// for a test network, so one past the age a checkpoint may be needs a newer release. No `electron` import.

import hoodiShipped from './hoodi-checkpoint.json'
import sepoliaShipped from './sepolia-checkpoint.json'
import { chooseCheckpoint, MAX_CHECKPOINT_AGE_SECONDS } from './checkpoint.js'
import { TESTNET_ENDPOINTS } from './endpoints.js'
import type { EthTestSeam } from './test-seam.js'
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
}

export function ethTestnetsConfig ({ switchedOff, seam, nowSeconds, shipped = SHIPPED }: TestnetInputs): NonNullable<HostConfig['ethTestnets']> {
  const clients: Partial<Record<EthTestNetwork, LightClientConfig>> = {}
  const off: Partial<Record<EthTestNetwork, string>> = {}
  for (const network of ETH_TEST_NETWORKS) {
    if (switchedOff) {
      off[network] = 'the Ethereum light client is switched off, so no test network can be read'
      continue
    }
    const { root, timestamp } = shipped[network]
    const choice = chooseCheckpoint({ root, timestamp }, undefined, nowSeconds)
    if (choice.ok) {
      const { executionRpcs, consensusRpc } = TESTNET_ENDPOINTS[network]
      clients[network] = { executionRpcs: [...executionRpcs], consensusRpc, checkpoint: choice.checkpoint.root, network }
    } else if (choice.problem === 'clock-behind') {
      off[network] = `this computer's clock is behind the ${network} checkpoint this release ships, so its age cannot be judged; setting the clock right lets ${network} start`
    } else {
      off[network] = `the ${network} checkpoint this release ships is ${days(choice.ageSeconds)} old, past the ${days(MAX_CHECKPOINT_AGE_SECONDS)} a checkpoint may be; installing a newer release brings a recent one`
    }
  }
  return { clients, ...(Object.keys(off).length > 0 && { off }), ...(seam?.testnetRpcs !== undefined && { fixtureRpcs: seam.testnetRpcs }) }
}
