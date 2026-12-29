// A dApp that waits for a transaction with viem's own `waitForTransactionReceipt`, over the page's `window.ethereum` in the real shell, while the light client has not proved the
// transaction yet: it is pending, or in the newest block, which the client proves one block later, so the client says the words it says for a transaction no followed block holds.
// The page is answered what a node answers for a pending transaction (no receipt, and the transaction it sent with no block) and polls again at each block, never the provider being disconnected (4900), which ended the wait with an
// error while the transaction was mined. The transaction reverts, so the wait ends with a receipt whose status is `reverted`, and a reload of the page finds the same receipt. The chain
// is a JSON-RPC fixture whose errors are Helios's own words (`light-client/helios-errors.ts`, checked against the real servers by `tests/live-receipt.test.ts`).
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/helios/e2e/e2e-ethereum-wait-for-receipt.test.ts
import { createPublicClient, custom } from 'viem'
import type { Hex, PublicClient } from 'viem'
import { mainnet } from 'viem/chains'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { PHRASE } from '../../coin-lib/btc/tests/psbt-fixtures.js'
import { pressConfirm, waitConfirm } from '../../../../test/support/confirm-support.js'
import type { Reply as RpcReply, RpcCall } from '../../../../test/support/eth-rpc-fixture.js'
import { assertNoElectronSurvivors, closeElectron } from '../../../../test/support/launch-electron.mjs'
import { stubNativeDialogs } from '../../../../test/support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS, visit } from '../../../../test/support/qa-helpers.js'
import { startSeriesChain } from '../../../../test/support/series-chain-fixture.js'
import type { RunningSeriesChain } from '../../../../test/support/series-chain-fixture.js'
import { waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { allowOnThisSite, request } from '../../../../test/integrations/ethereum-support.js'
import type { Dapp } from '../../../../test/integrations/ethereum-support.js'
import { startAppServer } from '../../../../test/integrations/use-support.js'
import type { AppServer } from '../../../../test/integrations/use-support.js'

const ADDRESS = '0x9858EfFD232B4033E47d90003D41EC34EcaEda94'
const TARGET = '0x00000000000000000000000000000000000000c1'
/** The data of the transaction the chain mines as reverted. */
const REVERTING = '0x5d3d0a01'
/** How many reads of a mined transaction the light client has not proved yet, whatever block it is asked of, then how many of its receipt alone. */
const NEWEST_BLOCK_READS = 2
const RECEIPT_ONLY_READS = 1

let app: ElectronApplication
let chrome: Page
let chain: RunningSeriesChain
const behind = new Map<string, { newest: number, receiptOnly: number }>()
const servers: AppServer[] = []

const heliosError = (message: string): RpcReply => ({ error: { code: -32000, message } })

/** What the light client says while it cannot prove a transaction yet: its own words for a transaction nothing holds, and for a block it has not passed. */
function lightClient (call: RpcCall): RpcReply | undefined {
  if (call.method !== 'eth_getTransactionReceipt' && call.method !== 'eth_getTransactionByHash') return undefined
  const hash = String(call.params[0])
  const mined = chain.mined.find((entry) => entry.tx.hash === hash)
  if (mined === undefined) return call.method === 'eth_getTransactionReceipt' ? heliosError('receipt not found') : chain.pending.some((tx) => tx.hash === hash) ? heliosError('block not found') : undefined
  const left = behind.get(hash)
  if (left === undefined) return undefined
  if (left.newest > 0) {
    left.newest -= 1
    return heliosError(`block ${String(mined.block)} is outside EIP-2935 ring buffer range (latest: ${String(mined.block)}, buffer size: 8191)`)
  }
  if (call.method === 'eth_getTransactionReceipt' && left.receiptOnly > 0) {
    left.receiptOnly -= 1
    return heliosError('receipt not found')
  }
  return undefined
}

beforeAll(async () => {
  chain = await startSeriesChain({ handle: lightClient })
  const launched = await launchShell({ env: { ORIVON_TEST_WALLET_MNEMONIC: PHRASE, ORIVON_TEST_ETH_FIXTURES: JSON.stringify({}), ORIVON_TEST_ETH_RPC: chain.url } })
  app = launched.app
  chrome = launched.chrome
  await stubNativeDialogs(app)
}, 120_000)

afterAll(async () => {
  await closeElectron(app).catch(() => {})
  await Promise.all(servers.map(async (server) => { await server.close() }))
  await chain?.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** A page of its own origin, connected through the ordinary question as a dApp's `eth_requestAccounts` asks it. */
async function dapp (): Promise<Dapp> {
  const server = await startAppServer({ '/': { type: 'text/html; charset=utf-8', body: '<!doctype html><title>dapp</title><body>dapp</body>' } })
  servers.push(server)
  const where: Dapp = { server, view: await visit(app, chrome, `${server.origin}/`) }
  const connecting = request(where, 'eth_requestAccounts')
  await allowOnThisSite(app)
  expect(await connecting).toEqual({ ok: true, result: [ADDRESS] })
  return where
}

/** viem's public client over the page's own `window.ethereum.request`: the reads are the ones its actions build, and an error carries the code the wallet answered. */
function viemOf (where: Dapp): PublicClient {
  return createPublicClient({
    chain: mainnet,
    pollingInterval: 400,
    transport: custom({
      request: async ({ method, params }: { method: string, params?: unknown }) => {
        const reply = await request(where, method, params)
        if (reply.ok) return reply.result
        throw Object.assign(new Error(reply.message ?? 'The request was refused.'), { code: reply.code })
      }
    })
  })
}

const reads = (): string[] => chain.calls.filter((call) => call.method === 'eth_getTransactionReceipt' || call.method === 'eth_getTransactionByHash').map((call) => call.method)

it('[app:ethereum-wait-for-receipt-polls-while-unproven] polls through a transaction that is pending and in a block the light client has not followed, and ends with the receipt of a reverted transaction, also after a reload of the page', async () => {
  const where = await dapp()
  const viem = viemOf(where)
  chain.reverts.add(REVERTING)
  chain.hold = true

  const sending = request(where, 'eth_sendTransaction', [{ from: ADDRESS, to: TARGET, value: '0x0', data: REVERTING }])
  await allowOnThisSite(app)
  await pressConfirm(await waitConfirm(app))
  const sent = await sending
  expect(sent).toMatchObject({ ok: true })
  const hash = (sent as { result: Hex }).result

  // The head moves on a block a second, as a chain's does, and the wait asks again at each. It starts while the transaction is pending: there is no receipt, and the transaction has no block.
  const ticker = setInterval(() => { chain.takeNonce(chain.nonceOf(TARGET), TARGET) }, 700)
  const waiting = viem.waitForTransactionReceipt({ hash, pollingInterval: 400, timeout: 60_000 })
  const settled = waiting.then((receipt) => ({ receipt }), (error: unknown) => ({ error }))
  expect(await waitFor(() => reads().length >= 4, 30_000), 'the page asked for the pending transaction at least four times').toBe(true)
  expect(await request(where, 'eth_getTransactionReceipt', [hash])).toEqual({ ok: true, result: null })
  expect(await request(where, 'eth_getTransactionByHash', [hash])).toMatchObject({ ok: true, result: { hash, blockNumber: null, blockHash: null } })

  // It is mined, and reverts. The light client has not followed its block for two reads, and the receipt alone is missing for one more.
  behind.set(hash, { newest: NEWEST_BLOCK_READS, receiptOnly: RECEIPT_ONLY_READS })
  chain.release()
  expect(chain.mined.find((entry) => entry.tx.hash === hash)?.status).toBe(0)
  try {
    const ended = await Promise.race([settled, new Promise<{ late: true }>((resolve) => { setTimeout(() => { resolve({ late: true }) }, 45_000) })])
    expect(ended, 'the wait ended with a receipt, not with an error and not too late').toEqual({ receipt: expect.objectContaining({ status: 'reverted', transactionHash: hash }) as unknown })
  } finally {
    clearInterval(ticker)
  }
  const block = chain.mined.find((entry) => entry.tx.hash === hash)?.block ?? 0
  expect(await viem.getBlock({ blockNumber: BigInt(block), includeTransactions: true })).toMatchObject({ transactions: [hash] })
  expect(behind.get(hash)).toEqual({ newest: 0, receiptOnly: 0 })

  // The page is loaded again, as it is by whoever kept the hash: the wait finds the receipt that is in a block now.
  await where.view.reload()
  await where.view.waitForLoadState('load')
  const again = viemOf(where)
  expect(await again.waitForTransactionReceipt({ hash, timeout: 20_000 })).toMatchObject({ status: 'reverted', transactionHash: hash, blockNumber: BigInt(block) })
  expect(await again.getTransaction({ hash })).toMatchObject({ hash, blockNumber: BigInt(block) })
}, QA_TEST_TIMEOUT_MS * 3)
