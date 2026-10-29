import { describe, expect, it } from 'vitest'
import { TESTNET_ENDPOINTS } from '../../../../main/verifier/endpoints.js'
import hoodiCheckpoint from '../../../../main/verifier/hoodi-checkpoint.json'
import sepoliaCheckpoint from '../../../../main/verifier/sepolia-checkpoint.json'
import { allowlisted } from '../../egress.js'
import { startHeliosLightClient } from '../light-client.js'
import type { LightClient } from '../../service.js'

// Opt-in, live: ORIVON_LIVE_ETH=1 npx vitest run src/protocols/verifier-host/light-client/tests/live-testnets.test.ts
// It contacts the test networks' RPC and beacon endpoints, so no ordinary run does. Each light client starts from the checkpoint the release ships and
// is timed to its first verified block, which is how long a person waits for the first read of a network after turning test networks on.
// With Helios 0.11.1 it fails for both networks (Hoodi is refused; Sepolia's current bootstrap cannot be read, and its server answers one only for a
// checkpoint finalized in the last minutes): the Test networks section of the decision on sending a transaction says what settles that.

const LIVE = process.env['ORIVON_LIVE_ETH'] === '1'
const nodeFetch = globalThis.fetch
const CHECKPOINTS = { sepolia: sepoliaCheckpoint, hoodi: hoodiCheckpoint }
const CHAIN_IDS = { sepolia: '0xaa36a7', hoodi: '0x88bb0' }

async function until (client: LightClient, ms: number): Promise<void> {
  const deadline = Date.now() + ms
  while (client.status().state !== 'synced') {
    if (Date.now() > deadline) throw new Error(`light client did not sync: ${JSON.stringify(client.status())}`)
    await new Promise((resolve) => setTimeout(resolve, 500))
  }
}

describe.skipIf(!LIVE)('a test network\'s light client, live', () => {
  it.each(['sepolia', 'hoodi'] as const)('%s syncs from the checkpoint the release ships and answers with its own chain id', async (network) => {
    const { executionRpcs, consensusRpc } = TESTNET_ENDPOINTS[network]
    const fetch = allowlisted([...executionRpcs, consensusRpc], async (url, init) => await nodeFetch(url, init), 'the light client')
    const started = Date.now()
    const client = startHeliosLightClient({ executionRpcs, consensusRpc, checkpoint: CHECKPOINTS[network].root, network }, fetch, () => {})
    await until(client, 180_000)
    console.log(`${network}: first verified block after ${String(Date.now() - started)} ms`, client.status())
    expect(await client.provider.request({ method: 'eth_chainId' })).toBe(CHAIN_IDS[network])
  }, 240_000)
})
