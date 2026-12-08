import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { encodeFunctionData, parseAbi } from 'viem'
import type { Hex } from 'viem'
import { DEFAULT_ENDPOINTS } from '../../../../../main/verifier/endpoints.js'
import { allowlisted } from '../../../../../protocols/verifier-host/egress.js'
import { answerEthRpc } from '../../../../../protocols/verifier-host/eth-rpc.js'
import { failedInTheCall } from '../../../../../protocols/verifier-host/least-gas.js'
import type { EthSource } from '../../../../../protocols/verifier-host/eth-rpc.js'
import { startHeliosLightClient } from '../light-client.js'
import type { LightClient } from '../protocol.js'

// Opt-in, live: ORIVON_LIVE_ETH=1 npx vitest run src/protocols/verifier-host/light-client/tests/live-estimate-gas.test.ts
// It contacts mainnet RPC and beacon endpoints, so no ordinary run does. For calls on the newest blocks that call another contract, it asks the host's `eth_estimateGas` and checks the answer
// against the least limit a full node's `eth_call` succeeds at, found here by bisection: at least that, and within 1.5 percent above it. It prints what each cost against Helios's own estimate.

const LIVE = process.env['ORIVON_LIVE_ETH'] === '1'
const nodeFetch = globalThis.fetch
/** A full node, asked only for what the answer is checked against. */
const NODE = DEFAULT_ENDPOINTS.executionRpcs[2]
const USDC: Hex = '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48'
const MULTICALL3: Hex = '0xca11bde05977b3631167028862be2a173976ca11'
const TRANSFER_TOPIC = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef'
const erc20 = parseAbi(['function transfer(address to, uint256 amount) returns (bool)', 'function balanceOf(address owner) view returns (uint256)'])
const multicall = parseAbi(['function aggregate3((address target, bool allowFailure, bytes callData)[] calls) payable returns ((bool success, bytes returnData)[])'])

/** The node's answer; its own JSON-RPC error is thrown as `NodeRefused`, and a failure to reach it (a rate limit, a reset) is asked again, so a busy node is never read as a call that fails. */
class NodeRefused extends Error {}
async function node (method: string, params: readonly unknown[]): Promise<unknown> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      const response = await nodeFetch(NODE, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })
      const body = await response.json() as { result?: unknown, error?: { message?: string } }
      if (body.error !== undefined) throw new NodeRefused(body.error.message ?? 'the node refused')
      return body.result
    } catch (error) {
      if (error instanceof NodeRefused || attempt >= 6) throw error
      await new Promise((resolve) => setTimeout(resolve, 500 * attempt))
    }
  }
}

async function checkpoint (): Promise<string> {
  const body = await (await nodeFetch(`${DEFAULT_ENDPOINTS.consensusRpc}/eth/v1/beacon/states/head/finality_checkpoints`)).json() as { data: { finalized: { root: string } } }
  return body.data.finalized.root
}

async function until (client: LightClient, ms: number): Promise<void> {
  const deadline = Date.now() + ms
  while (client.status().state !== 'synced') {
    if (Date.now() > deadline) throw new Error(`light client did not sync: ${JSON.stringify(client.status())}`)
    await new Promise((resolve) => setTimeout(resolve, 500))
  }
}

/** The least limit the full node runs the call at, at `block`, by bisection between what fails and the most a transaction may be given. */
async function leastOnTheNode (tx: Record<string, string>, block: string): Promise<bigint> {
  const succeeds = async (gas: bigint): Promise<boolean> => {
    try {
      await node('eth_call', [{ ...tx, gas: `0x${gas.toString(16)}` }, block])
      return true
    } catch (error) {
      if (error instanceof NodeRefused) return false
      throw error
    }
  }
  let lo = 20_999n
  let hi = 16_777_216n
  expect(await succeeds(hi), 'the call succeeds at the most a transaction may be given').toBe(true)
  while (lo + 1n < hi) {
    const mid = (lo + hi) / 2n
    if (await succeeds(mid)) hi = mid
    else lo = mid
  }
  return hi
}

describe.skipIf(!LIVE)('eth_estimateGas through the light client, live', () => {
  let client: LightClient
  let source: EthSource
  const timed = { calls: 0, ms: 0 }

  beforeAll(async () => {
    const root = await checkpoint()
    const fetch = allowlisted([...DEFAULT_ENDPOINTS.executionRpcs, DEFAULT_ENDPOINTS.consensusRpc], async (url, init) => await nodeFetch(url, init), 'the light client')
    client = startHeliosLightClient({ executionRpcs: DEFAULT_ENDPOINTS.executionRpcs, consensusRpc: DEFAULT_ENDPOINTS.consensusRpc, checkpoint: root }, fetch, () => {})
    await until(client, 180_000)
    // Every request the host makes of the client is counted and timed.
    source = {
      provider: { request: async (request) => {
        const started = performance.now()
        try { return await client.provider.request(request) } finally { if (request.method === 'eth_call') { timed.calls += 1; timed.ms += performance.now() - started } }
      } },
      status: () => client.status(),
      ccipRequest: async () => { throw new Error('no offchain lookup expected') },
      by: 'helios'
    }
  }, 240_000)
  afterAll(async () => { await client.stop?.() })

  /** A holder of USDC: the recipient of one of its transfers in the last blocks. */
  async function holder (): Promise<Hex> {
    const head = BigInt(await node('eth_blockNumber', []) as string)
    const logs = await node('eth_getLogs', [{ address: USDC, topics: [TRANSFER_TOPIC], fromBlock: `0x${(head - 6n).toString(16)}`, toBlock: `0x${head.toString(16)}` }]) as Array<{ topics: string[], data: string }>
    const found = logs.find((log) => BigInt(log.data) > 10n)
    if (found === undefined) throw new Error('no USDC transfer in the last blocks')
    return `0x${(found.topics[2] as string).slice(26)}`
  }

  async function compare (name: string, tx: Record<string, string>): Promise<void> {
    const asked = await answerEthRpc({ kind: 'eth-rpc', method: 'eth_estimateGas', params: [tx, 'latest'] }, source)
    expect(asked, `${name}: ${JSON.stringify(asked)}`).toMatchObject({ ok: true })
    if (!asked.ok) return
    const searched = BigInt(asked.result as string)
    if (asked.answeredBy.block === undefined) throw new Error('the answer names no block')
    const block = `0x${asked.answeredBy.block.toString(16)}`
    const least = await leastOnTheNode(tx, block)
    expect(searched, `${name}: at least the least limit that succeeds`).toBeGreaterThanOrEqual(least)
    expect((searched - least) * 1000n, `${name}: within 1.5 percent of it`).toBeLessThan(searched * 15n)
    // Measured afterwards on the same block: Helios's own estimate, and what the search cost over it.
    timed.calls = 0
    timed.ms = 0
    const startedSearch = performance.now()
    await answerEthRpc({ kind: 'eth-rpc', method: 'eth_estimateGas', params: [tx, block] }, source)
    const searchMs = performance.now() - startedSearch
    const searchCalls = timed.calls
    const startedBare = performance.now()
    const bare = BigInt(await client.provider.request({ method: 'eth_estimateGas', params: [tx, block] }) as string)
    const bareMs = performance.now() - startedBare
    console.error(`[live-estimate-gas] ${name}: block ${block}, helios ${String(bare)} in ${bareMs.toFixed(0)} ms; least ${String(least)}; node ${String(BigInt(await node('eth_estimateGas', [tx, block]) as string))}; host ${String(searched)} in ${searchMs.toFixed(0)} ms with ${String(searchCalls)} calls (${timed.ms.toFixed(0)} ms in them)`)
  }

  it('answers a token transfer through a proxy with a limit the call succeeds at, within 1.5 percent of the least', async () => {
    const from = await holder()
    const data = encodeFunctionData({ abi: erc20, functionName: 'transfer', args: ['0x000000000000000000000000000000000000dEaD', 1n] })
    await compare('usdc-transfer', { from, to: USDC, data })
  }, 240_000)

  it('answers a batch of calls through Multicall3, a frame deeper, with a limit the call succeeds at, within 1.5 percent of the least', async () => {
    const owner = await holder()
    const balance = encodeFunctionData({ abi: erc20, functionName: 'balanceOf', args: [owner] })
    const data = encodeFunctionData({ abi: multicall, functionName: 'aggregate3', args: [[0, 1, 2, 3].map(() => ({ target: USDC, allowFailure: false, callData: balance }))] })
    await compare('multicall3-balances', { from: owner, to: MULTICALL3, data })
  }, 240_000)

  it('answers a call that fails at every limit as reverted, and tells a halt for lack of gas, which a larger limit cures, from it', async () => {
    const broke = '0x000000000000000000000000000000000000dEaD'
    const transfer = encodeFunctionData({ abi: erc20, functionName: 'transfer', args: [broke, 10n ** 18n] })
    expect(await answerEthRpc({ kind: 'eth-rpc', method: 'eth_estimateGas', params: [{ from: broke, to: USDC, data: transfer }, 'latest'] }, source)).toMatchObject({ ok: false, failure: 'reverted' })
    // Helios's own words for a call that runs out of gas, and for a limit under the cost of the transaction: the host reads both as the call failing, so the search goes on to a limit that runs.
    const from = await holder()
    const small = encodeFunctionData({ abi: erc20, functionName: 'transfer', args: [broke, 1n] })
    const short = await client.provider.request({ method: 'eth_call', params: [{ from, to: USDC, data: small, gas: '0x6000' }, 'latest'] }).then(() => undefined, (error: unknown) => error)
    expect(failedInTheCall(short), String(short)).toBe(true)
    const under = await client.provider.request({ method: 'eth_call', params: [{ from, to: USDC, data: small, gas: '0x5300' }, 'latest'] }).then(() => undefined, (error: unknown) => error)
    expect(failedInTheCall(under), String(under)).toBe(true)
  }, 240_000)

  it('answers a plain transfer with 21,000 in one try', async () => {
    const from = await holder()
    timed.calls = 0
    const asked = await answerEthRpc({ kind: 'eth-rpc', method: 'eth_estimateGas', params: [{ from, to: '0x000000000000000000000000000000000000dEaD', value: '0x0' }, 'latest'] }, source)
    expect(asked).toMatchObject({ ok: true, result: '0x5208' })
    expect(timed.calls).toBe(1)
  }, 240_000)
})
