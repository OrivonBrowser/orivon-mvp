import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createServer } from 'node:http'
import { lookup } from 'node:dns/promises'
import type { AddressInfo } from 'node:net'
import type { Server } from 'node:http'
import { createEnsResolver } from '../../../../ens/integration/resolver.js'
import type { CcipRequest } from '../../../../../protocols/resolution/eth-call.js'
import { HELIOS } from '../../../../../protocols/resolution/records.js'
import type { Eip1193Provider, EthNetSelection } from '../../../../../protocols/resolution/eth-net-selection.js'
import { followingLookups } from '../../lookup-following.js'
import { ETHEREUM_ENDPOINTS } from '../../endpoints.js'
import { allowlisted, guardedCcipRequest } from '../../../../../protocols/verifier-host/egress.js'
import { createDirectFetch } from '../../../../../protocols/verifier-host/direct-fetch.js'
import { startHeliosLightClient } from '../light-client.js'
import type { LightClient } from '../protocol.js'

/** The selection whose only node is the light client, which proves every answer and follows the offchain lookups of the names it reads. */
function lightClientOnly (provider: Eip1193Provider, ccipRequest: CcipRequest): EthNetSelection {
  const entry = { id: HELIOS.id, name: HELIOS.provider, proven: HELIOS.proven, provider: followingLookups(provider, ccipRequest), followsOffchain: 'whole-call' as const }
  return () => [entry]
}

/** The real answer for `host`, exactly as `guardedCcipRequest` will pin its dial to: this test hits real CCIP gateways, so a stub address would only ever fail to connect. */
async function resolveHost (host: string): Promise<string[]> {
  return (await lookup(host, { all: true })).map((entry) => entry.address)
}

const ccipFetch = createDirectFetch({ allowPost: true, allowRedirect: true })
const ccipRequest: CcipRequest = async (p) => await guardedCcipRequest(p, { directFetch: ccipFetch, fetch: async (url, init) => await nodeFetch(url, init), resolveHost, direct: true })

// Opt-in, live: ORIVON_LIVE_ETH=1 npx vitest run src/packages/helios/integration/light-client/tests/live-ens.test.ts
// It contacts mainnet RPC and beacon endpoints, so no ordinary run does.

const LIVE = process.env['ORIVON_LIVE_ETH'] === '1'
const nodeFetch = globalThis.fetch

/** The configured beacon API's finalized root: this test is about resolution, not about choosing a checkpoint. */
async function checkpoint (): Promise<string> {
  const body = await (await nodeFetch(`${ETHEREUM_ENDPOINTS.consensusRpc}/eth/v1/beacon/states/head/finality_checkpoints`)).json() as { data: { finalized: { root: string } } }
  return body.data.finalized.root
}

async function until (client: LightClient, ms: number): Promise<void> {
  const deadline = Date.now() + ms
  while (client.status().state !== 'synced') {
    if (Date.now() > deadline) throw new Error(`light client did not sync: ${JSON.stringify(client.status())}`)
    await new Promise((resolve) => setTimeout(resolve, 500))
  }
}

describe.skipIf(!LIVE)('ENS through the light client, live', () => {
  let proxy: Server
  let proxyUrl = ''

  beforeAll(async () => {
    // Forwards to the real execution RPC, altering one byte of every eth_getProof answer.
    proxy = createServer((req, res) => {
      let body = ''
      req.on('data', (chunk: Buffer) => { body += chunk.toString() })
      req.on('end', () => {
        void (async () => {
          const upstream = await nodeFetch(ETHEREUM_ENDPOINTS.executionRpcs[0], { method: 'POST', headers: { 'content-type': 'application/json' }, body })
          let text = await upstream.text()
          if (body.includes('eth_getProof')) text = text.replace(/"(0x[0-9a-f]{40,})"/, (_m, hex: string) => `"${hex.slice(0, -1)}${hex.endsWith('0') ? '1' : '0'}"`)
          res.writeHead(upstream.status, { 'content-type': 'application/json' }).end(text)
        })()
      })
    })
    await new Promise<void>((resolve) => { proxy.listen(0, '127.0.0.1', resolve) })
    proxyUrl = `http://127.0.0.1:${String((proxy.address() as AddressInfo).port)}`
  })
  afterAll(() => { proxy.close() })

  it('resolves the five names to the kinds their contenthashes name', async () => {
    const root = await checkpoint()
    const fetch = allowlisted([...ETHEREUM_ENDPOINTS.executionRpcs, ETHEREUM_ENDPOINTS.consensusRpc], async (url, init) => await nodeFetch(url, init), 'the light client')
    const client = startHeliosLightClient({ executionRpcs: ETHEREUM_ENDPOINTS.executionRpcs, consensusRpc: ETHEREUM_ENDPOINTS.consensusRpc, checkpoint: root }, fetch, () => {})
    await until(client, 120_000)
    const fallbacks: string[] = []
    const resolver = createEnsResolver({ ethNet: lightClientOnly(client.provider, ccipRequest), log: (m) => { fallbacks.push(m) } })
    const kinds: Record<string, string | undefined> = {}
    for (const name of ['vitalik.eth', 'ens.eth', 'tornadocash.eth', 'app.ens.eth', 'uniswap.eth']) {
      const records = await resolver.resolve(name)
      const [record] = records
      kinds[name] = record?.pointer.kind
      expect(record?.provenance.via).toBe('chain')
      expect(new Set(records.map((r) => r.provenance.via === 'chain' ? r.provenance.block : undefined)).size).toBe(1)
      if (name === 'vitalik.eth') expect(records).toContainEqual(expect.objectContaining({ type: 'link', key: 'url' }))
    }
    expect(fallbacks).toEqual([])
    expect(kinds).toEqual({ 'vitalik.eth': 'ipfs', 'ens.eth': 'swarm', 'tornadocash.eth': 'ipfs', 'app.ens.eth': 'ipns-key', 'uniswap.eth': 'dnslink' })
  }, 240_000)

  it("answers ENS's readiness names: an offchain name through CCIP-Read, and a missing subname of a v1 name as not found", async () => {
    const root = await checkpoint()
    const fetch = allowlisted([...ETHEREUM_ENDPOINTS.executionRpcs, ETHEREUM_ENDPOINTS.consensusRpc], async (url, init) => await nodeFetch(url, init), 'the light client')
    const client = startHeliosLightClient({ executionRpcs: ETHEREUM_ENDPOINTS.executionRpcs, consensusRpc: ETHEREUM_ENDPOINTS.consensusRpc, checkpoint: root }, fetch, () => {})
    await until(client, 120_000)
    const resolver = createEnsResolver({ ethNet: lightClientOnly(client.provider, ccipRequest) })
    await expect(resolver.resolve('test.offchaindemo.eth')).resolves.toEqual([])
    await expect(resolver.resolve('orivon-unregistered.vitalik.eth')).rejects.toMatchObject({ failure: 'not-found' })
  }, 240_000)

  it('refuses the answer when the RPC alters a proof', async () => {
    const root = await checkpoint()
    const fetch = allowlisted([proxyUrl, ETHEREUM_ENDPOINTS.consensusRpc], async (url, init) => await nodeFetch(url, init), 'the light client')
    const client = startHeliosLightClient({ executionRpcs: [proxyUrl], consensusRpc: ETHEREUM_ENDPOINTS.consensusRpc, checkpoint: root }, fetch, () => {})
    await until(client, 120_000)
    const resolver = createEnsResolver({ ethNet: lightClientOnly(client.provider, async () => { throw new Error('no offchain lookup expected') }) })
    await expect(resolver.resolve('vitalik.eth')).rejects.toMatchObject({ failure: 'unverifiable' })
  }, 240_000)
})
