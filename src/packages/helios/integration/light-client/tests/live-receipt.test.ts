import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ETHEREUM_ENDPOINTS } from '../../endpoints.js'
import { NET_FUNCTIONS } from '../../eth-answers.js'
import { allowlisted } from '../../../../../protocols/verifier-host/egress.js'
import { answerEthRpc } from '../../eth-rpc.js'
import type { EthSource } from '../../eth-rpc.js'
import { notYetInABlock } from '../helios-errors.js'
import { startHeliosLightClient } from '../light-client.js'
import type { LightClient } from '../protocol.js'
import { NO_RECEIPT_WORDS, NO_TRANSACTION, TOO_OLD_WORDS } from './recorded/transaction-answers.js'

// Opt-in, live: ORIVON_LIVE_ETH=1 npx vitest run src/packages/helios/integration/light-client/tests/live-receipt.test.ts
// It contacts mainnet RPC and beacon endpoints, so no ordinary run does. It checks the words Helios gives for a transaction it cannot prove yet against
// `notYetInABlock`, and that a mined transaction that reverted is read as a node reads it.

const LIVE = process.env['ORIVON_LIVE_ETH'] === '1'
const nodeFetch = globalThis.fetch
/** A full node, asked only for what Helios is checked against. */
const NODE = ETHEREUM_ENDPOINTS.executionRpcs[2]

async function node (method: string, params: readonly unknown[], url: string = NODE): Promise<unknown> {
  const response = await nodeFetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })
  return ((await response.json()) as { result?: unknown }).result
}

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

describe.skipIf(!LIVE)('a transaction read through the light client, live', () => {
  let client: LightClient
  let source: EthSource
  const ask = async (method: string, params: readonly unknown[]): Promise<Awaited<ReturnType<typeof answerEthRpc>>> => await answerEthRpc({ kind: 'eth-rpc', method, params }, source)

  beforeAll(async () => {
    const root = await checkpoint()
    const fetch = allowlisted([...ETHEREUM_ENDPOINTS.executionRpcs, ETHEREUM_ENDPOINTS.consensusRpc], async (url, init) => await nodeFetch(url, init), 'the light client')
    client = startHeliosLightClient({ executionRpcs: ETHEREUM_ENDPOINTS.executionRpcs, consensusRpc: ETHEREUM_ENDPOINTS.consensusRpc, checkpoint: root }, fetch, () => {})
    await until(client, 180_000)
    source = { provider: client.provider, status: () => client.status(), ccipRequest: async () => { throw new Error('no offchain lookup expected') }, by: 'helios' }
  }, 240_000)
  afterAll(async () => { await client.stop?.() })

  it('gives the receipt of a mined transaction that reverted as a node does, and the module answers it as reverted', async () => {
    const head = BigInt(await node('eth_blockNumber', []) as string) - 20n
    let reverted: { transactionHash: string, blockNumber: string } | undefined
    for (let at = head; reverted === undefined && at > head - 40n; at -= 1n) {
      const receipts = await node('eth_getBlockReceipts', [`0x${at.toString(16)}`]) as Array<{ status: string, transactionHash: string, blockNumber: string }>
      reverted = receipts.find((receipt) => receipt.status === '0x0')
    }
    expect(reverted, 'a reverted transaction in the last 60 blocks').toBeDefined()
    const reply = await ask('eth_getTransactionReceipt', [reverted?.transactionHash])
    expect(reply).toMatchObject({ ok: true, result: { status: '0x0', transactionHash: reverted?.transactionHash, blockNumber: reverted?.blockNumber } })
    if (!reply.ok) return
    expect(NET_FUNCTIONS['getTransactionReceipt']?.answer(reply.result)).toMatchObject({ status: 0, blockNumber: Number(reverted?.blockNumber) })
  }, 120_000)

  it('says a transaction that is still pending, and one no server knows, in words `notYetInABlock` takes for a transaction not in a block yet', async () => {
    const filter = await node('eth_newPendingTransactionFilter', []) as string
    await new Promise((resolve) => setTimeout(resolve, 3_000))
    const pending: string[] = []
    for (const hash of (await node('eth_getFilterChanges', [filter]) as string[]).slice(-12)) {
      const there = await node('eth_getTransactionByHash', [hash]) as { blockNumber: string | null } | null
      if (there !== null && there.blockNumber === null) pending.push(hash)
    }
    expect(pending.length, 'pending transactions the node holds').toBeGreaterThan(0)
    for (const hash of pending.slice(0, 3)) {
      for (const method of ['eth_getTransactionReceipt', 'eth_getTransactionByHash']) {
        const reply = await ask(method, [hash])
        // A transaction may have been mined meanwhile; any other answer is Helios saying it cannot prove it yet.
        if (reply.ok) continue
        expect(reply.failure, `${method} of a pending transaction`).toBe('unavailable')
        expect(notYetInABlock(reply.reason), `${method}: ${reply.reason}`).toBe(true)
      }
    }
    const unknown = await ask('eth_getTransactionReceipt', [`0x${'ab'.repeat(32)}`])
    expect(unknown.ok, 'a receipt no server holds').toBe(false)
    if (!unknown.ok) expect(notYetInABlock(unknown.reason), unknown.reason).toBe(true)
  }, 120_000)

  it('says a transaction of the newest block, which it has not followed yet, in the same words, and then gives it', async () => {
    let seen = 0n
    for (let blocks = 0; blocks < 3;) {
      const head = BigInt(await node('eth_blockNumber', []) as string)
      if (head === seen) {
        await new Promise((resolve) => setTimeout(resolve, 400))
        continue
      }
      seen = head
      blocks += 1
      const block = await node('eth_getBlockByNumber', [`0x${head.toString(16)}`, false]) as { transactions: string[] }
      const hash = block.transactions[block.transactions.length - 1]
      let given = false
      for (let attempt = 0; attempt < 30 && !given; attempt += 1) {
        const reply = await ask('eth_getTransactionReceipt', [hash])
        if (reply.ok) {
          expect(reply.result).toMatchObject({ transactionHash: hash })
          given = true
          continue
        }
        expect(notYetInABlock(reply.reason), reply.reason).toBe(true)
        await new Promise((resolve) => setTimeout(resolve, 1_000))
      }
      expect(given, `the receipt of a transaction of block ${String(head)}, within 30 s`).toBe(true)
    }
  }, 240_000)

  it('answers a transaction nobody has, and one of a block too old to prove, as the recording the payments are tested over says', async () => {
    const unknown = `0x${'ab'.repeat(32)}`
    const head = BigInt(await node('eth_blockNumber', []) as string)
    // Not every server keeps blocks that old: the first that does names the transaction.
    let old: string | undefined
    for (const url of ETHEREUM_ENDPOINTS.executionRpcs) {
      const block = await node('eth_getBlockByNumber', [`0x${(head - 20_000n).toString(16)}`, false], url).catch((): undefined => undefined) as { transactions?: string[] } | null | undefined
      old ??= block?.transactions?.[0]
    }
    if (old === undefined) throw new Error('no server gave a block 20,000 blocks old')
    // The numbers are those of the moment: what is held to the recording is the wording.
    const said = async (method: string, hash: string): Promise<unknown> => {
      const reply = await ask(method, [hash])
      return reply.ok ? reply.result : reply.reason.replaceAll(/\d{8,}/g, 'N')
    }
    const wording = (recorded: unknown): unknown => typeof recorded === 'string' ? recorded.replaceAll(/\d{8,}/g, 'N') : recorded
    const found = { unknown: { receipt: await said('eth_getTransactionReceipt', unknown), transaction: await said('eth_getTransactionByHash', unknown) }, old: { receipt: await said('eth_getTransactionReceipt', old), transaction: await said('eth_getTransactionByHash', old) } }
    console.log(JSON.stringify(found))
    expect(found).toEqual({
      unknown: { receipt: wording(NO_RECEIPT_WORDS), transaction: NO_TRANSACTION },
      old: { receipt: wording(TOO_OLD_WORDS), transaction: wording(TOO_OLD_WORDS) }
    })
  }, 120_000)
})
