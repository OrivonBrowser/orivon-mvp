// A site's `eth_sendTransaction` that names no gas, from a real page in the real shell: the transaction is signed with the node's estimate and a half more, so a call that needs more than the gas a
// run of it used is mined and not reverted. The call is the one a reverse registrar's `setName` makes: a run with no limit used 36,104 gas, which the light client gave as its estimate, and the least
// limit it succeeds at is 36,223, since the call inside it is handed 63/64 of what is left. The chain is a JSON-RPC fixture that mines a transaction only when its limit is at least what the call needs.
//
//   node scripts/build-e2e.mjs && node scripts/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-ethereum-send-gas-margin.test.ts
import { parseTransaction } from 'viem'
import type { Hex } from 'viem'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { PHRASE } from '../../src/wallet/btc/tests/psbt-fixtures.js'
import { confirmGone, pressConfirm, waitConfirm } from '../support/confirm-support.js'
import { ethRpcHandler, startEthRpcFixture } from '../support/eth-rpc-fixture.js'
import type { Reply as RpcReply, RpcCall, RunningEthRpcFixture } from '../support/eth-rpc-fixture.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { noNativeDialogs, stubNativeDialogs } from '../support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS, visit } from '../support/qa-helpers.js'
import { allowOnThisSite, request } from './ethereum-support.js'
import type { Dapp } from './ethereum-support.js'
import { startAppServer } from './use-support.js'
import type { AppServer } from './use-support.js'

const ADDRESS = '0x9858EfFD232B4033E47d90003D41EC34EcaEda94'
const REGISTRAR = '0xd86e32499ecafe9c181dd7410f93a1a9bb61ef0d'
const SET_NAME = '0x3121db1c0000000000000000000000000c8b0442753e888b6261bc94a02cefed4c56b90c0000000000000000000000000000000000000000000000000000000000000040000000000000000000000000000000000000000000000000000000000000000a6f7269766f6e2e65746800000000000000000000000000000000000000000000'
/** The gas of a run of the call with no limit, which is what the light client answers `eth_estimateGas`, and the least limit the call succeeds at. */
const BARE_ESTIMATE = 36_104n
const LEAST_THAT_RUNS = 36_223n
/** The block the fixture serves, whose gas limit is 30,000,000. */
const BLOCK_GAS_LIMIT = 30_000_000n

let app: ElectronApplication
let chrome: Page
let rpc: RunningEthRpcFixture
const servers: AppServer[] = []

/** The fixture chain, with the estimate the light client gives for the call and a base fee in its blocks, so a transaction is the dynamic-fee kind. */
function chain (call: RpcCall): RpcReply | undefined {
  if (call.method === 'eth_estimateGas') return { result: `0x${BARE_ESTIMATE.toString(16)}` }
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

it('[app:ethereum-send-gas-covers-what-a-call-hands-on] signs a transaction that names no gas with the estimate and a half more, so a call that needs more than its bare estimate is mined, and keeps a gas the page names', async () => {
  const where = await dapp()
  const connecting = request(where, 'eth_requestAccounts')
  await allowOnThisSite(app)
  expect(await connecting).toEqual({ ok: true, result: [ADDRESS] })

  // The page names no gas: the wallet asks for the estimate and the block, and the limit it signs covers the call.
  const sending = request(where, 'eth_sendTransaction', [{ to: REGISTRAR, data: SET_NAME }])
  await allowOnThisSite(app)
  await pressConfirm(await waitConfirm(app))
  const sent = await sending
  expect(sent).toMatchObject({ ok: true })
  expect(rpc.sends).toHaveLength(1)
  const unnamed = parseTransaction(rpc.sends[0] as Hex)
  expect(unnamed.gas).toBe(BARE_ESTIMATE * 3n / 2n)
  expect(unnamed.gas).toBeLessThan(BLOCK_GAS_LIMIT * 9n / 10n)
  // The fixture chain mines a transaction whose limit is at least what the call needs: the estimate alone would have been reverted.
  const mined = (gas: bigint | undefined): boolean => gas !== undefined && gas >= LEAST_THAT_RUNS
  expect(mined(BARE_ESTIMATE)).toBe(false)
  expect(mined(unnamed.gas)).toBe(true)
  expect(rpc.calls.filter((call) => call.method === 'eth_estimateGas')).toHaveLength(1)

  // A gas the page names is signed as named, with no margin and no estimate.
  const estimates = rpc.calls.filter((call) => call.method === 'eth_estimateGas').length
  const named = request(where, 'eth_sendTransaction', [{ to: REGISTRAR, data: SET_NAME, gas: '0xc350' }])
  await pressConfirm(await waitConfirm(app))
  expect(await named).toMatchObject({ ok: true })
  expect(parseTransaction(rpc.sends[1] as Hex).gas).toBe(50_000n)
  expect(rpc.calls.filter((call) => call.method === 'eth_estimateGas')).toHaveLength(estimates)

  expect(await confirmGone(app)).toBe(true)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS * 3)
