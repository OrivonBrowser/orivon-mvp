import { describe, expect, it } from 'vitest'
import { MalformedAnswer, NotFoundAnswer } from '../../../../main/verifier/checkpoint-fetch.js'
import { TESTNET_ENDPOINTS } from '../../../../main/verifier/endpoints.js'
import hoodiCheckpoint from '../../../../main/verifier/hoodi-checkpoint.json'
import sepoliaCheckpoint from '../../../../main/verifier/sepolia-checkpoint.json'
import { ethTestnetsConfig } from '../../../../main/verifier/testnet-config.js'
import { allowlisted } from '../../egress.js'
import { startHeliosLightClient } from '../light-client.js'
import type { LightClientConfig } from '../../protocol.js'
import type { LightClient } from '../../service.js'

// Opt-in, live: ORIVON_LIVE_ETH=1 npx vitest run src/protocols/verifier-host/light-client/tests/live-testnets.test.ts
// It contacts the test networks' RPC and beacon endpoints, so no ordinary run does. Each light client starts from the checkpoint the host would
// give it (testnet-config.ts: an agreed fresh one from the network's beacon servers, the release's when they cannot be asked) and is timed to its
// first verified block, which is how long a person waits for the first read of a network after turning test networks on. Sepolia's consensus
// server bootstraps only the newest finalized checkpoint, so it syncs only from a fresh one; Hoodi's also from the release's.
// Helios refuses a newest block over 60 s old, and its newest block is the attested header of the server's latest finality update. Hoodi's server
// publishes one every slot; Sepolia's (Lodestar) publishes one when finality moves, once an epoch, so a client started in the other five
// minutes finds its newest block too old and fails with "out of sync". Each test therefore starts its client just after the network's server
// has published a finality update, and logs how long that took.

const LIVE = process.env['ORIVON_LIVE_ETH'] === '1'
const nodeFetch = globalThis.fetch
const SHIPPED = { sepolia: sepoliaCheckpoint, hoodi: hoodiCheckpoint }
const CHAIN_IDS = { sepolia: '0xaa36a7', hoodi: '0x88bb0' }

/** What the host's beacon request does with an answer: a 404 is an answer, any other status a failure, a body that is not JSON malformed. */
async function beaconJson (url: string): Promise<unknown> {
  const response = await nodeFetch(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(6_000) })
  if (response.status === 404) throw new NotFoundAnswer(`${url} answered 404`)
  if (!response.ok) throw new Error(`${url} answered ${String(response.status)}`)
  try {
    return await response.json()
  } catch {
    throw new MalformedAnswer(`${url} did not answer with JSON`)
  }
}

async function until (client: LightClient, ms: number): Promise<void> {
  const deadline = Date.now() + ms
  while (client.status().state !== 'synced') {
    if (Date.now() > deadline) throw new Error(`light client did not sync: ${JSON.stringify(client.status())}`)
    await new Promise((resolve) => setTimeout(resolve, 500))
  }
}

/** How old the newest block of a finality update may be when the client starts: Helios refuses 60 s, and the start takes a few seconds. */
const FRESH_UPDATE_SECONDS = 25
const UPDATE_WAIT_MS = 10 * 60_000

/** Waits until the network's consensus server publishes a finality update whose attested block is recent, and says how long that took. */
async function awaitFreshFinalityUpdate (network: 'sepolia' | 'hoodi'): Promise<number> {
  const { consensusRpc, genesisSeconds } = TESTNET_ENDPOINTS[network]
  const started = Date.now()
  for (;;) {
    const update = await beaconJson(`${consensusRpc}/eth/v1/beacon/light_client/finality_update`) as { data: { attested_header: { beacon: { slot: string } } } }
    const age = Date.now() / 1000 - (genesisSeconds + Number(update.data.attested_header.beacon.slot) * 12)
    if (age <= FRESH_UPDATE_SECONDS) return Date.now() - started
    if (Date.now() - started > UPDATE_WAIT_MS) throw new Error(`${network}'s consensus server published no finality update in ${String(UPDATE_WAIT_MS / 1000)} s; the last one was ${String(Math.round(age))} s old`)
    await new Promise((resolve) => setTimeout(resolve, 3_000))
  }
}

async function syncsAndAnswers (network: 'sepolia' | 'hoodi', config: LightClientConfig): Promise<void> {
  const { executionRpcs, consensusRpc } = TESTNET_ENDPOINTS[network]
  const fetch = allowlisted([...executionRpcs, consensusRpc], async (url, init) => await nodeFetch(url, init), 'the light client')
  const started = Date.now()
  const client = startHeliosLightClient(config, fetch, (message) => {
    if (message.type === 'status') console.log(`${network}: after ${String(Date.now() - started)} ms`, JSON.stringify(message.status))
  })
  await until(client, 180_000)
  console.log(`${network}: first verified block after ${String(Date.now() - started)} ms`, client.status())
  expect(await client.provider.request({ method: 'eth_chainId' })).toBe(CHAIN_IDS[network])
}

describe.skipIf(!LIVE)('a test network\'s light client, live', () => {
  it.each(['sepolia', 'hoodi'] as const)('%s syncs from the checkpoint the host chooses and answers with its own chain id', async (network) => {
    console.log(`${network}: waited ${String(await awaitFreshFinalityUpdate(network))} ms for a finality update`)
    const { clients, off } = await ethTestnetsConfig({ switchedOff: false, seam: undefined, nowSeconds: Math.floor(Date.now() / 1000), get: beaconJson })
    const config = clients[network]
    if (config === undefined) throw new Error(`the host would start no ${network} client: ${off?.[network] ?? 'no reason given'}`)
    console.log(`${network}: ${config.checkpoint === SHIPPED[network].root ? 'the release\'s checkpoint' : 'a checkpoint fetched now'}`)
    await syncsAndAnswers(network, config)
  }, 15 * 60_000)

  it('hoodi syncs from the checkpoint the release ships, when the beacon servers cannot be asked', async () => {
    await awaitFreshFinalityUpdate('hoodi')
    const { clients, off } = await ethTestnetsConfig({ switchedOff: false, seam: undefined, nowSeconds: Math.floor(Date.now() / 1000) })
    const config = clients.hoodi
    if (config === undefined) throw new Error(`the host would start no hoodi client: ${off?.hoodi ?? 'no reason given'}`)
    expect(config.checkpoint).toBe(hoodiCheckpoint.root)
    await syncsAndAnswers('hoodi', config)
  }, 240_000)
})
