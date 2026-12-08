// A site's `eth_sendTransaction` whose signed transaction the execution server refuses, from a real page in the real shell. The person confirmed and the Account signed, so the
// refusal is the network's and not the call's: the page is told `-32003`, "Transaction rejected", with words that say why (never `-32602`, which says its parameters were wrong,
// and never the server's own text), the log names the reason as one word, and the address is free for the next send. The tip the transaction paid is what the fee history of the
// last blocks says, since the node's suggestion alone is below what a full pool takes. A refusal no word of the list says keeps the server's own words in the log, with the address and the
// amount taken out, and the page is told only that the server refused it. The chain is a JSON-RPC fixture.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/wallet/e2e/e2e-ethereum-send-refused.test.ts
import { parseTransaction } from 'viem'
import type { Hex } from 'viem'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { PHRASE } from '../../../wallet/btc/tests/psbt-fixtures.js'
import { confirmGone, pressConfirm, waitConfirm } from '../../../../test/support/confirm-support.js'
import { ethRpcHandler, startEthRpcFixture } from '../../../../test/support/eth-rpc-fixture.js'
import type { Reply as RpcReply, RpcCall, RunningEthRpcFixture } from '../../../../test/support/eth-rpc-fixture.js'
import { assertNoElectronSurvivors, closeElectron, mainOutput } from '../../../../test/support/launch-electron.mjs'
import { noNativeDialogs, stubNativeDialogs } from '../../../../test/support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS, visit } from '../../../../test/support/qa-helpers.js'
import { allowOnThisSite, request } from '../../../../test/integrations/ethereum-support.js'
import type { Dapp, Reply } from '../../../../test/integrations/ethereum-support.js'
import { startAppServer } from '../../../../test/integrations/use-support.js'
import type { AppServer } from '../../../../test/integrations/use-support.js'

const ADDRESS = '0x9858EfFD232B4033E47d90003D41EC34EcaEda94'
const RECIPIENT = '0x1111111111111111111111111111111111111111'
/** What a block of the fixture's fee history paid at its 50th percentile: more than the node's suggestion (1.5 gwei), which a full pool does not take. */
const RECENT_TIP = 2_000_000_000n
/** The account the server quotes in its own refusal; none of it may reach the log or the page. */
const QUOTED = '0x0C8B0442753E888B6261Bc94a02CEFEd4c56b90c'

type Refusal = { readonly code: number, readonly message: string }
const UNDERPRICED: Refusal = { code: -32000, message: 'transaction underpriced' }
const NO_FUNDS: Refusal = { code: -32000, message: `insufficient funds for gas * price + value: address ${QUOTED} have 0 want 1000000000000000` }
/** A refusal no word of the list says: the log keeps what the server said, without the address and the amount. */
const ODD: Refusal = { code: -32000, message: `the pool is closed for account ${QUOTED}, holding 100000000000000 wei` }

let app: ElectronApplication
let chrome: Page
let rpc: RunningEthRpcFixture
let refusal: Refusal = UNDERPRICED
const servers: AppServer[] = []

/** The fixture chain with a base fee in its blocks, so a transaction is the dynamic-fee kind, and a fee history whose rewards are above the node's suggestion. */
function chain (call: RpcCall): RpcReply | undefined {
  if (call.method === 'eth_sendRawTransaction') return { error: refusal }
  if (call.method === 'eth_feeHistory') {
    return { result: { oldestBlock: '0xf6', baseFeePerGas: Array.from({ length: 11 }, () => '0x1'), gasUsedRatio: Array.from({ length: 10 }, () => 0.5), reward: Array.from({ length: 10 }, () => [`0x${RECENT_TIP.toString(16)}`]) } }
  }
  if (call.method === 'eth_getBlockByNumber' || call.method === 'eth_getBlockByHash') {
    const block = ethRpcHandler(call)
    return 'result' in block && typeof block.result === 'object' && block.result !== null ? { result: { ...block.result, baseFeePerGas: '0x1' } } : block
  }
  return undefined
}

beforeAll(async () => {
  rpc = await startEthRpcFixture({ handle: chain })
  const launched = await launchShell({ env: { ORIVON_TEST_WALLET_MNEMONIC: PHRASE, ORIVON_TEST_ETH_FIXTURES: JSON.stringify({}), ORIVON_TEST_ETH_RPC: rpc.url } })
  app = launched.app
  chrome = launched.chrome
  await stubNativeDialogs(app)
}, 120_000)

afterAll(async () => {
  await closeElectron(app).catch(() => {})
  await Promise.all(servers.map(async (server) => { await server.close() }))
  await rpc.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

async function dapp (): Promise<Dapp> {
  const server = await startAppServer({ '/': { type: 'text/html; charset=utf-8', body: '<!doctype html><title>dapp</title><body>dapp</body>' } })
  servers.push(server)
  return { server, view: await visit(app, chrome, `${server.origin}/`) }
}

/** What the log said of sends so far: the lines that name the send. */
const sendLines = (): string[] => mainOutput(app).split('\n').filter((line) => line.includes('(eth_sendRawTransaction)'))

/** One `eth_sendTransaction` the person confirms. */
async function sendConfirmed (where: Dapp, first = false): Promise<Reply> {
  const sending = request(where, 'eth_sendTransaction', [{ to: RECIPIENT, value: '0x3b9aca00' }])
  if (first) await allowOnThisSite(app)
  await pressConfirm(await waitConfirm(app))
  return await sending
}

it('[app:ethereum-send-refused-is-transaction-rejected] answers -32003 with the words of the reason when the execution server refuses a signed transaction, names the reason as one word in the log, and frees the address for the next send', async () => {
  const where = await dapp()
  const connecting = request(where, 'eth_requestAccounts')
  await allowOnThisSite(app)
  expect(await connecting).toEqual({ ok: true, result: [ADDRESS] })

  // A fee the pool does not take: the page is told why, the server's own text is nowhere, and the one server heard the transaction once.
  refusal = UNDERPRICED
  const underpriced = await sendConfirmed(where, true)
  expect(underpriced).toEqual({ ok: false, code: -32003, message: 'Transaction rejected: its fee is below what the server takes now.' })
  expect(rpc.sends).toHaveLength(1)
  await expect.poll(sendLines).toHaveLength(1)
  expect(sendLines()[0]).toContain('failed: rejected: the server refused the transaction: underpriced (code -32000)')
  expect(sendLines()[0]).not.toContain('transaction underpriced')

  // A balance that does not cover it is the transaction's own refusal, said in its own words, and the address the server quotes is in neither the page's error nor the log.
  refusal = NO_FUNDS
  const poor = await sendConfirmed(where)
  expect(poor).toEqual({ ok: false, code: -32003, message: 'Transaction rejected: the balance does not cover its value and its fee.' })
  expect(rpc.sends).toHaveLength(2)
  await expect.poll(sendLines).toHaveLength(2)
  expect(sendLines()[1]).toContain('refused the transaction: insufficient-funds (code -32000)')
  expect(mainOutput(app).toLowerCase()).not.toContain(QUOTED.toLowerCase())

  // A refusal no word of the list says: the page is told only that the server refused it, and the log keeps the server's words with the address and the amount taken out.
  refusal = ODD
  const odd = await sendConfirmed(where)
  expect(odd).toEqual({ ok: false, code: -32003, message: 'Transaction rejected: the server refused it.' })
  expect(rpc.sends).toHaveLength(3)
  await expect.poll(sendLines).toHaveLength(3)
  expect(sendLines()[2]).toContain('refused the transaction: other (code -32000): the pool is closed for account , holding wei')
  expect(mainOutput(app)).not.toContain('100000000000000')
  expect(mainOutput(app).toLowerCase()).not.toContain(QUOTED.toLowerCase())

  // None of the transactions was left pending: the second was signed at the nonce the first was, and both paid the tip the fee history gave.
  const [one, two] = rpc.sends.map((raw) => parseTransaction(raw as Hex))
  expect(two?.nonce).toBe(one?.nonce)
  expect(one).toMatchObject({ type: 'eip1559', maxPriorityFeePerGas: RECENT_TIP })
  expect(two).toMatchObject({ type: 'eip1559', maxPriorityFeePerGas: RECENT_TIP })
  expect(rpc.calls.filter((call) => call.method === 'eth_feeHistory').map((call) => call.params.slice(1))).toContainEqual(['latest', [50]])

  expect(await confirmGone(app)).toBe(true)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS * 3)
