// A page that reads the chain and sends with ethers 6, in the real shell: it connects, reads the newest block, sends a transaction and waits for it. The library asks for
// the transaction it just sent before any node has it, then for its receipt at each new block. The chain is a JSON-RPC fixture whose head moves on once a transaction was sent,
// and which has the receipt from the second time it is asked.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/wallet/e2e/e2e-ethereum-library-sends-and-waits.test.ts
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { PHRASE } from '../../coin-lib/btc/tests/psbt-fixtures.js'
import { confirmGone, pressConfirm, waitConfirm } from '../../../../test/support/confirm-support.js'
import { ethRpcHandler, hashOfRaw, startEthRpcFixture } from '../../../../test/support/eth-rpc-fixture.js'
import type { Reply, RpcCall, RunningEthRpcFixture } from '../../../../test/support/eth-rpc-fixture.js'
import { assertNoElectronSurvivors, closeElectron } from '../../../../test/support/launch-electron.mjs'
import { noNativeDialogs, stubNativeDialogs } from '../../../../test/support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS, visit } from '../../../../test/support/qa-helpers.js'
import { allowOnThisSite } from '../../../../test/integrations/ethereum-support.js'
import { startAppServer } from '../../../../test/integrations/use-support.js'
import type { AppServer } from '../../../../test/integrations/use-support.js'
import { waitFor } from '../../../../test/support/smoke-helpers.mjs'

const ADDRESS = '0x9858EfFD232B4033E47d90003D41EC34EcaEda94'
const TO = '0x1111111111111111111111111111111111111111'
/** The library as its own package builds it for a page. */
const ETHERS = readFileSync(join(dirname(createRequire(import.meta.url).resolve('ethers')), '..', 'dist', 'ethers.umd.min.js'), 'utf8')

const PAGE = `<!doctype html><title>ethers dapp</title><body>dapp<script src="/ethers.js"></script><script>
  const provider = new ethers.BrowserProvider(window.ethereum)
  provider.pollingInterval = 500
  window.connect = async () => await (await provider.getSigner()).getAddress()
  window.read = async () => { const block = await provider.getBlock('latest'); return { number: block.number, hash: block.hash } }
  window.send = async () => {
    const sent = await (await provider.getSigner()).sendTransaction({ to: '${TO}', value: 1n })
    const receipt = await sent.wait()
    return { sent: sent.hash, mined: receipt.hash, status: receipt.status, block: receipt.blockNumber }
  }
  window.heard = []
  window.ethereum.on('message', (message) => { window.heard.push(message) })
  window.follow = async () => window.followed = await window.ethereum.request({ method: 'eth_subscribe', params: ['newHeads'] })
  window.unfollow = async () => await window.ethereum.request({ method: 'eth_unsubscribe', params: [window.followed] })
</script></body>`

let app: ElectronApplication
let chrome: Page
let view: Page
let rpc: RunningEthRpcFixture
let site: AppServer
let head = 0x100
let asked = 0

/** The fixture chain with a head that moves once a transaction was sent, a block as a library parses it, and the receipt of the transaction from the second time it is asked. */
function chain (call: RpcCall): Reply | undefined {
  const sent = rpc.sends[0]
  if (call.method === 'eth_blockNumber') {
    if (sent !== undefined) head += 1
    return { result: `0x${head.toString(16)}` }
  }
  if (call.method === 'eth_getBlockByNumber') {
    const block = ethRpcHandler(call)
    return 'result' in block ? { result: { ...block.result as object, number: String(call.params[0]).startsWith('0x') ? call.params[0] : `0x${head.toString(16)}`, baseFeePerGas: '0x1', difficulty: '0x0', extraData: '0x', nonce: '0x0000000000000000' } } : block
  }
  if (call.method === 'eth_getTransactionReceipt' && sent !== undefined && call.params[0] === hashOfRaw(sent)) {
    asked += 1
    if (asked < 2) return undefined
    return { result: { transactionHash: call.params[0], blockHash: `0x${'ab'.repeat(32)}`, blockNumber: `0x${head.toString(16)}`, transactionIndex: '0x0', from: ADDRESS, to: TO, status: '0x1', type: '0x2', gasUsed: '0x5208', cumulativeGasUsed: '0x5208', effectiveGasPrice: '0x3b9aca00', contractAddress: null, logsBloom: `0x${'00'.repeat(256)}`, logs: [] } }
  }
  return undefined
}

beforeAll(async () => {
  rpc = await startEthRpcFixture({ handle: chain })
  site = await startAppServer({ '/': { type: 'text/html; charset=utf-8', body: PAGE }, '/ethers.js': { type: 'text/javascript', body: ETHERS } })
  const launched = await launchShell({ env: { ORIVON_TEST_WALLET_MNEMONIC: PHRASE, ORIVON_TEST_ETH_FIXTURES: JSON.stringify({}), ORIVON_TEST_ETH_RPC: rpc.url } })
  app = launched.app
  chrome = launched.chrome
  await stubNativeDialogs(app)
}, 120_000)

afterAll(async () => {
  await closeElectron(app).catch(() => {})
  await site.close()
  await rpc.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** A function the page's own script made, run by the page. */
const run = async <T>(name: string): Promise<T> => await view.evaluate(async (fn) => await (window as unknown as Record<string, () => Promise<unknown>>)[fn]?.(), name) as T

it('[app:ethereum-a-library-reads-a-block-sends-and-waits] ethers 6 connects through window.ethereum, reads the newest block, sends a transaction and its wait() returns the receipt', async () => {
  view = await visit(app, chrome, `${site.origin}/`)

  const connecting = run<string>('connect')
  await allowOnThisSite(app)
  expect(await connecting).toBe(ADDRESS)
  expect(await run('read')).toEqual({ number: 0x100, hash: `0x${'ab'.repeat(32)}` })

  const sending = run<{ sent: string, mined: string, status: number, block: number }>('send')
  await allowOnThisSite(app)
  await pressConfirm(await waitConfirm(app))
  const done = await sending
  expect(rpc.sends).toHaveLength(1)
  expect(done.sent).toBe(hashOfRaw(rpc.sends[0] as string))
  expect(done).toMatchObject({ mined: done.sent, status: 1 })
  expect(asked).toBeGreaterThanOrEqual(2)

  expect(await confirmGone(app)).toBe(true)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS * 3)

it('[app:ethereum-subscriptions-are-told-while-a-page-waits] a connected page that called eth_subscribe hears each new block once as a message event, and ends it with eth_unsubscribe', async () => {
  const heard = async (): Promise<Array<{ type: string, data: { subscription: string, result: Record<string, unknown> } }>> => await view.evaluate(() => (window as unknown as { heard: never[] }).heard)

  // The page is the one of the test before: connected, and its transaction set the head of the chain moving.
  const id = await run<string>('follow')
  expect(id).toMatch(/^0x[0-9a-f]{32}$/)
  expect(await waitFor(async () => (await heard()).length >= 2, 40_000), 'two blocks were told').toBe(true)
  const blocks = await heard()
  expect(blocks.every(({ type, data }) => type === 'eth_subscription' && data.subscription === id && data.result['transactions'] === undefined)).toBe(true)
  const numbers = blocks.map(({ data }) => Number(data.result['number']))
  expect(numbers, 'in order, each once').toEqual([...new Set(numbers)].sort((a, b) => a - b))
  expect(numbers[0]).toBeGreaterThan(0x100)

  expect(await run('unfollow')).toBe(true)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS * 2)
