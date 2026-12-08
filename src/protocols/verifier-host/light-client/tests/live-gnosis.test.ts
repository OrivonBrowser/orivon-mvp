import { describe, expect, it } from 'vitest'
import { MalformedAnswer, NotFoundAnswer, fetchAgreedCheckpoint } from '../../../../main/verifier/checkpoint-fetch.js'
import type { FetchOutcome } from '../../../../main/verifier/checkpoint-fetch.js'
import { GNOSIS_ENDPOINTS } from '../../../../packages/helios/integration/endpoints.js'
import { CHAIN_PARAMS } from '../../../../packages/helios/integration/chain-params.js'
import { checkChain } from '../chain-check.js'

// Opt-in, live: ORIVON_LIVE_ETH=1 npx vitest run --silent=false --reporter=verbose src/protocols/verifier-host/light-client/tests/live-gnosis.test.ts
// It contacts Gnosis Chain's default beacon and execution servers, so no ordinary run does. It proves the numbers of chain-params.ts against what the
// two beacon servers say of themselves, then fetches the checkpoint a Gnosis light client would start from by the rule the Helios package's page follows (`fetchAgreedCheckpoint`), and asks each
// execution server for its chain id. It also takes each beacon server in turn as the person's own, the one server asked. Nothing here starts a light client.

const LIVE = process.env['ORIVON_LIVE_ETH'] === '1'
const nodeFetch = globalThis.fetch

/** One attempt at a checkpoint, as the Helios package's page makes it: Orivon's two beacon servers, which must agree, or `own` alone when the person named one. */
async function fetchGnosisCheckpoint (get: (url: string) => Promise<unknown>, nowSeconds: number, own?: string): Promise<FetchOutcome> {
  const options = { chain: CHAIN_PARAMS.gnosis, deadlineMs: 10_000 }
  if (own !== undefined) return await fetchAgreedCheckpoint(get, [own], own, nowSeconds, { ...options, minServers: 1 })
  return await fetchAgreedCheckpoint(get, GNOSIS_ENDPOINTS.checkpointBeaconApis, GNOSIS_ENDPOINTS.consensusRpc, nowSeconds, options)
}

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

describe.skipIf(!LIVE)('Gnosis Chain\'s servers, live', () => {
  it.each(GNOSIS_ENDPOINTS.checkpointBeaconApis)('%s names the slot time, epoch length and first slot chain-params.ts holds', async (server) => {
    const spec = await beaconJson(`${server}/eth/v1/config/spec`) as { data: Record<string, string> }
    const genesis = await beaconJson(`${server}/eth/v1/beacon/genesis`) as { data: { genesis_time: string } }
    expect(spec.data['CONFIG_NAME']).toBe('gnosis')
    expect(Number(spec.data['SECONDS_PER_SLOT'])).toBe(CHAIN_PARAMS.gnosis.secondsPerSlot)
    expect(Number(spec.data['SLOTS_PER_EPOCH'])).toBe(CHAIN_PARAMS.gnosis.slotsPerEpoch)
    expect(Number(genesis.data.genesis_time)).toBe(CHAIN_PARAMS.gnosis.genesisSeconds)
  }, 30_000)

  it('gives a checkpoint both beacon servers name, at the first slot of an epoch, less than ten hours old', async () => {
    const now = Math.floor(Date.now() / 1000)
    const outcome = await fetchGnosisCheckpoint(beaconJson, now)
    if (!outcome.ok) throw new Error(`no checkpoint was agreed: ${outcome.problem}`)
    const { root, slot, timestamp, servers } = outcome.checkpoint
    console.log(`[live] Gnosis checkpoint ${root} at slot ${String(slot)}, ${String(now - timestamp)} s old, agreed by ${String(servers.length)} servers`)
    expect(slot % CHAIN_PARAMS.gnosis.slotsPerEpoch).toBe(0)
    expect(now - timestamp).toBeLessThanOrEqual(CHAIN_PARAMS.gnosis.maxCheckpointAgeSeconds)
    for (const server of servers) {
      const named = await beaconJson(`${server}/eth/v1/beacon/blocks/${String(slot)}/root`) as { data: { root: string } }
      expect(named.data.root, server).toBe(root)
    }
  }, 60_000)

  it.each(GNOSIS_ENDPOINTS.checkpointBeaconApis)('gives a checkpoint from %s alone when the person names it as their consensus server, and asks no other server', async (own) => {
    const now = Math.floor(Date.now() / 1000)
    const asked: string[] = []
    const outcome = await fetchGnosisCheckpoint(async (url) => { asked.push(url); return await beaconJson(url) }, now, own)
    if (!outcome.ok) throw new Error(`${own} gave no checkpoint: ${outcome.problem}`)
    const { root, slot, timestamp, servers } = outcome.checkpoint
    console.log(`[live] ${own} alone: ${root} at slot ${String(slot)}, ${String(now - timestamp)} s old, ${String(asked.length)} requests`)
    expect(servers).toEqual([own])
    expect(asked.length).toBeGreaterThan(0)
    expect(asked.every((url) => url.startsWith(own))).toBe(true)
    expect(slot % CHAIN_PARAMS.gnosis.slotsPerEpoch).toBe(0)
    expect(now - timestamp).toBeLessThanOrEqual(CHAIN_PARAMS.gnosis.maxCheckpointAgeSeconds)
  }, 60_000)

  it('has every default execution server answer chain 100', async () => {
    const { usable, wrong } = await checkChain(GNOSIS_ENDPOINTS.executionRpcs, nodeFetch, CHAIN_PARAMS.gnosis)
    expect(wrong).toEqual([])
    expect(usable).toEqual([...GNOSIS_ENDPOINTS.executionRpcs])
    for (const endpoint of GNOSIS_ENDPOINTS.executionRpcs) {
      const answer = await nodeFetch(endpoint, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_chainId', params: [] }), signal: AbortSignal.timeout(10_000) })
      expect((await answer.json() as { result?: string }).result, endpoint).toBe('0x64')
    }
  }, 60_000)
})
