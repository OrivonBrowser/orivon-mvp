import { describe, expect, it } from 'vitest'
import { FINALIZED_HEADER_PATH } from '../../../../main/verifier/checkpoint-fetch.js'
import { TESTNET_ENDPOINTS } from '../../../../main/verifier/endpoints.js'
import hoodiCheckpoint from '../../../../main/verifier/hoodi-checkpoint.json'
import sepoliaCheckpoint from '../../../../main/verifier/sepolia-checkpoint.json'
import type { WebFetch } from '../../../../protocols/gateways/allowlisted-fetch.js'
import { startHeliosLightClient } from '../../../../protocols/verifier-host/light-client/light-client.js'
import { createChainSource } from '../chain-source.js'
import { storedCheckpoints } from '../checkpoints.js'

// Opt-in, live: ORIVON_LIVE_ETH=1 npx vitest run src/packages/helios/integration/tests/live-testnets.test.ts
// It contacts the test networks' RPC and beacon endpoints, so no ordinary run does. Each network's source is the one the package's page makes (`createChainSource`) over the page's own
// `fetch`, started from the checkpoint the page chooses (an agreed fresh one from the network's beacon servers, the release's when they cannot be asked) and timed to its first verified
// answer, which is how long a person waits for the first read of a network after turning test networks on. Sepolia's consensus server bootstraps only the newest finalized checkpoint, so
// it syncs only from a fresh one; Hoodi's also from the release's.
// Helios refuses a newest block over 60 s old, and its newest block is the attested header of the server's latest finality update. Hoodi's server publishes one every slot; Sepolia's
// (Lodestar) publishes one when finality moves, once an epoch, so a client started in the other five minutes finds its newest block too old and fails with "out of sync". Each test therefore
// starts its client just after the network's server has published a finality update, and logs how long that took.

const LIVE = process.env['ORIVON_LIVE_ETH'] === '1'
const nodeFetch = globalThis.fetch as WebFetch
const SHIPPED = { sepolia: sepoliaCheckpoint, hoodi: hoodiCheckpoint }
const CHAIN_IDS = { sepolia: '0xaa36a7', hoodi: '0x88bb0' }
type Network = 'sepolia' | 'hoodi'

/** The page's `fetch`, with the answers of a beacon server's finalized header refused when `beaconServersAsked` is false, so the release's checkpoint is the one left to start from. */
function pageFetch (beaconServersAsked: boolean): WebFetch {
  return async (url, init) => {
    if (!beaconServersAsked && url.includes(FINALIZED_HEADER_PATH)) throw new TypeError('the beacon servers cannot be asked in this test')
    return await nodeFetch(url, init)
  }
}

function memoryStorage (): Pick<Storage, 'getItem' | 'setItem'> {
  const values = new Map<string, string>()
  return { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => { values.set(key, value) } }
}

/** How old the newest block of a finality update may be when the client starts: Helios refuses 60 s, and the start takes a few seconds. */
const FRESH_UPDATE_SECONDS = 25
const UPDATE_WAIT_MS = 10 * 60_000

/** Waits until the network's consensus server publishes a finality update whose attested block is recent, and says how long that took. */
async function awaitFreshFinalityUpdate (network: Network): Promise<number> {
  const { consensusRpc, genesisSeconds } = TESTNET_ENDPOINTS[network]
  const started = Date.now()
  for (;;) {
    const response = await nodeFetch(`${consensusRpc}/eth/v1/beacon/light_client/finality_update`, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(6_000) })
    const update = await response.json() as { data: { attested_header: { beacon: { slot: string } } } }
    const age = Date.now() / 1000 - (genesisSeconds + Number(update.data.attested_header.beacon.slot) * 12)
    if (age <= FRESH_UPDATE_SECONDS) return Date.now() - started
    if (Date.now() - started > UPDATE_WAIT_MS) throw new Error(`${network}'s consensus server published no finality update in ${String(UPDATE_WAIT_MS / 1000)} s; the last one was ${String(Math.round(age))} s old`)
    await new Promise((resolve) => setTimeout(resolve, 3_000))
  }
}

/** Starts the network's source as the page does and asks it for the chain id until the client has synced; says which checkpoint it started from and how long that took. */
async function syncsAndAnswers (network: Network, beaconServersAsked: boolean): Promise<void> {
  let startedFrom: string | undefined
  const start: typeof startHeliosLightClient = (config, ...rest) => {
    startedFrom = config.checkpoint
    return startHeliosLightClient(config, ...rest)
  }
  const source = createChainSource({ network, fetch: pageFetch(beaconServersAsked), store: storedCheckpoints(memoryStorage()), start })
  const started = Date.now()
  try {
    let answer: unknown
    for (;;) {
      try {
        answer = await source.provider.request({ method: 'eth_chainId' })
        break
      } catch (error) {
        if (Date.now() - started > 180_000) throw new Error(`light client did not sync: ${JSON.stringify(source.status())} (${String(error)})`)
        await new Promise((resolve) => setTimeout(resolve, 500))
      }
    }
    console.log(`${network}: first verified answer after ${String(Date.now() - started)} ms, from ${startedFrom === SHIPPED[network].root ? 'the release\'s checkpoint' : 'a checkpoint fetched now'}`, source.status())
    expect(answer).toBe(CHAIN_IDS[network])
    if (!beaconServersAsked) expect(startedFrom).toBe(SHIPPED[network].root)
  } finally {
    source.release()
  }
}

describe.skipIf(!LIVE)('a test network\'s light client, live', () => {
  it.each(['sepolia', 'hoodi'] as const)('%s syncs from the checkpoint the page chooses and answers with its own chain id', async (network) => {
    console.log(`${network}: waited ${String(await awaitFreshFinalityUpdate(network))} ms for a finality update`)
    await syncsAndAnswers(network, true)
  }, 15 * 60_000)

  it('hoodi syncs from the checkpoint the release ships, when the beacon servers cannot be asked', async () => {
    await awaitFreshFinalityUpdate('hoodi')
    await syncsAndAnswers('hoodi', false)
  }, 240_000)
})
