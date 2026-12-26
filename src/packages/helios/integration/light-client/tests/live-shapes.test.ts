import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { allowlisted } from '../../../../../protocols/verifier-host/egress.js'
import { readResult } from '../../../../wallet/eth/page/eip1193-reads.js'
import type { ReadShape } from '../../../../wallet/eth/page/eip1193.js'
import { ETHEREUM_ENDPOINTS } from '../../endpoints.js'
import { NET_FUNCTIONS } from '../../eth-answers.js'
import { answerEthRpc } from '../../eth-rpc.js'
import type { EthSource } from '../../eth-rpc.js'
import { startHeliosLightClient } from '../light-client.js'
import type { LightClient } from '../protocol.js'

// Opt-in, live: ORIVON_LIVE_ETH=1 npx vitest run src/packages/helios/integration/light-client/tests/live-shapes.test.ts
// It contacts mainnet RPC and beacon endpoints, so no ordinary run does. Every member a full node gives of a block, a transaction, a receipt and a log
// reaches a page that reads them through the light client, with the same value: a library throws on the first one that is missing.

const LIVE = process.env['ORIVON_LIVE_ETH'] === '1'
const nodeFetch = globalThis.fetch
const NODE = 'https://ethereum-rpc.publicnode.com'

type Fields = Record<string, unknown>

async function node (method: string, params: readonly unknown[]): Promise<unknown> {
  const response = await nodeFetch(NODE, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })
  return ((await response.json()) as { result?: unknown }).result
}

/** What a full node adds that Helios does not hand on: a block's size, and the time of a transaction's block, which the block itself says. No library asks for either. */
const NOT_FROM_HELIOS: readonly string[] = ['size', 'blockTimestamp']

/** The members of `there` that `here` lacks or gives another value, letter case apart. */
function differences (there: Fields, here: Fields): string[] {
  const plain = (value: unknown): string => (JSON.stringify(value) ?? 'missing').toLowerCase()
  return Object.keys(there).filter((name) => there[name] !== null && !(here[name] === undefined && NOT_FROM_HELIOS.includes(name)) && plain(there[name]) !== plain(here[name])).map((name) => `${name}: ${plain(there[name]).slice(0, 60)} read as ${plain(here[name]).slice(0, 60)}`)
}

describe.skipIf(!LIVE)('what a page reads of the chain through the light client, live', () => {
  let client: LightClient
  let source: EthSource
  const read = async (fn: string, args: readonly unknown[], shape: ReadShape): Promise<unknown> => {
    const asked = NET_FUNCTIONS[fn]
    if (asked === undefined) throw new Error(`${fn} is not a function of the network's module`)
    const { method, params } = asked.request(args)
    const reply = await answerEthRpc({ kind: 'eth-rpc', method, params }, source)
    if (!reply.ok) throw new Error(`${method}: ${reply.reason}`)
    return readResult(shape, asked.answer(reply.result))
  }

  beforeAll(async () => {
    const root = (await (await nodeFetch(`${ETHEREUM_ENDPOINTS.consensusRpc}/eth/v1/beacon/states/head/finality_checkpoints`)).json() as { data: { finalized: { root: string } } }).data.finalized.root
    const fetch = allowlisted([...ETHEREUM_ENDPOINTS.executionRpcs, ETHEREUM_ENDPOINTS.consensusRpc], async (url, init) => await nodeFetch(url, init), 'the light client')
    client = startHeliosLightClient({ executionRpcs: ETHEREUM_ENDPOINTS.executionRpcs, consensusRpc: ETHEREUM_ENDPOINTS.consensusRpc, checkpoint: root }, fetch, () => {})
    const deadline = Date.now() + 180_000
    while (client.status().state !== 'synced') {
      if (Date.now() > deadline) throw new Error(`light client did not sync: ${JSON.stringify(client.status())}`)
      await new Promise((resolve) => setTimeout(resolve, 500))
    }
    source = { provider: client.provider, status: () => client.status(), ccipRequest: async () => { throw new Error('no offchain lookup expected') }, by: 'helios' }
  }, 240_000)
  afterAll(async () => { await client.stop?.() })

  it('is every member a full node gives of a recent block, its transactions in full, a receipt and its logs', async () => {
    const at = `0x${(BigInt(await node('eth_blockNumber', []) as string) - 5n).toString(16)}`
    const there = await node('eth_getBlockByNumber', [at, true]) as Fields & { transactions: Fields[] }
    const full = await read('getBlock', [at, { full: true }], 'block') as Fields & { transactions: Fields[] }
    const { transactions, ...head } = there
    expect(differences(head, full)).toEqual([])
    expect(full.transactions).toHaveLength(transactions.length)
    const sorts = new Map(transactions.map((transaction, index) => [transaction['type'], index]))
    for (const [type, index] of sorts) expect(differences(transactions[index] as Fields, full.transactions[index] as Fields), `a transaction of type ${String(type)}`).toEqual([])
    for (const [type, index] of sorts) {
      const hash = (transactions[index] as Fields)['hash']
      const receipt = await node('eth_getTransactionReceipt', [hash]) as Fields & { logs: Fields[] }
      const ours = await read('getTransactionReceipt', [hash], 'receipt') as Fields & { logs: Fields[] }
      expect(differences({ ...receipt, logs: null }, ours), `the receipt of type ${String(type)}`).toEqual([])
      receipt.logs.forEach((log, position) => { expect(differences(log, ours.logs[position] as Fields), `log ${String(position)} of type ${String(type)}`).toEqual([]) })
    }
  }, 120_000)
})
