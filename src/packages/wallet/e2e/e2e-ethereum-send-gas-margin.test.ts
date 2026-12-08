// A site's `eth_estimateGas` and `eth_sendTransaction`, from a real page in the real shell. The call is the one a reverse registrar's `setName` makes: a run with no limit used 36,104 gas, which the
// light client gives as its own estimate, and the least limit it succeeds at is 36,223, since the call inside it is handed 63/64 of what is left. The host answers a page's estimate with the least
// limit it finds by trying the call at limits (calls at one block), so a page that sends with the gas it was given is mined. A send that names no gas is signed with that estimate and a half more.
// The chain is a JSON-RPC fixture that mines a transaction, and succeeds at a call, only when the limit is at least what the call needs.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/wallet/e2e/e2e-ethereum-send-gas-margin.test.ts
import { parseTransaction } from 'viem'
import type { Hex } from 'viem'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { PHRASE } from '../../../wallet/btc/tests/psbt-fixtures.js'
import { confirmGone, pressConfirm, waitConfirm } from '../../../../test/support/confirm-support.js'
import { ethRpcHandler, startEthRpcFixture } from '../../../../test/support/eth-rpc-fixture.js'
import type { Reply as RpcReply, RpcCall, RunningEthRpcFixture } from '../../../../test/support/eth-rpc-fixture.js'
import { assertNoElectronSurvivors, closeElectron } from '../../../../test/support/launch-electron.mjs'
import { noNativeDialogs, stubNativeDialogs } from '../../../../test/support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS, visit } from '../../../../test/support/qa-helpers.js'
import { allowOnThisSite, request } from '../../../../test/integrations/ethereum-support.js'
import type { Dapp } from '../../../../test/integrations/ethereum-support.js'
import { connectDapp } from '../../../../test/integrations/ethereum-events-support.js'
import { startAppServer } from '../../../../test/integrations/use-support.js'
import type { AppServer } from '../../../../test/integrations/use-support.js'

const ADDRESS = '0x9858EfFD232B4033E47d90003D41EC34EcaEda94'
const REGISTRAR = '0xd86e32499ecafe9c181dd7410f93a1a9bb61ef0d'
const SET_NAME = '0x3121db1c0000000000000000000000000c8b0442753e888b6261bc94a02cefed4c56b90c0000000000000000000000000000000000000000000000000000000000000040000000000000000000000000000000000000000000000000000000000000000a6f7269766f6e2e65746800000000000000000000000000000000000000000000'
/** The gas of a run of the call with no limit, which is what the light client answers `eth_estimateGas`, and the least limit the call succeeds at. */
const BARE_ESTIMATE = 36_104n
const LEAST_THAT_RUNS = 36_223n
/** What the host answers: the search tries 36,104 (fails), 39,011, 37,557, 36,830 and 36,467, which succeeds, and stops within 1.5 percent of the 36,104 that failed. */
const SEARCHED_ESTIMATE = 36_467n
const hex = (value: bigint): string => `0x${value.toString(16)}`
/** The block the fixture serves, whose gas limit is 30,000,000. */
const BLOCK_GAS_LIMIT = 30_000_000n

let app: ElectronApplication
let chrome: Page
let rpc: RunningEthRpcFixture
const servers: AppServer[] = []

/** The gas a try of the call is given, which no other read of the chain carries. */
const triedAt = (call: RpcCall): bigint | undefined => {
  const gas = (call.params[0] as { gas?: string } | undefined)?.gas
  return call.method === 'eth_call' && gas !== undefined ? BigInt(gas) : undefined
}

/** The fixture chain, with the estimate the light client gives for the call, a call that succeeds only with the gas it needs, and a base fee in its blocks, so a transaction is the dynamic-fee kind. */
function chain (call: RpcCall): RpcReply | undefined {
  if (call.method === 'eth_estimateGas') return { result: hex(BARE_ESTIMATE) }
  const tried = triedAt(call)
  if (tried !== undefined) return tried >= LEAST_THAT_RUNS ? { result: '0x' } : { error: { code: 3, message: 'execution reverted', data: '0x' } }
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

it('[app:ethereum-send-gas-covers-what-a-call-hands-on] signs a transaction that names no gas with the estimate and a half more, so a call that needs more than a run of it used is mined, and keeps a gas the page names', async () => {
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
  expect(unnamed.gas).toBe(SEARCHED_ESTIMATE * 3n / 2n)
  expect(unnamed.gas).toBeLessThan(BLOCK_GAS_LIMIT * 9n / 10n)
  // The fixture chain mines a transaction whose limit is at least what the call needs: the gas of a run alone would have been reverted.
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

it('[app:ethereum-estimate-gas-is-the-least-limit-that-succeeds] answers eth_estimateGas with the least limit the call succeeds at, found at one block, so a transaction sent with that gas is mined', async () => {
  const where = await dapp()
  await connectDapp(app, where, ADDRESS)
  const before = rpc.calls.length
  const asked = await request(where, 'eth_estimateGas', [{ from: ADDRESS, to: REGISTRAR, data: SET_NAME }])
  expect(asked).toEqual({ ok: true, result: hex(SEARCHED_ESTIMATE) })
  const own = rpc.calls.slice(before)
  const tries = own.map(triedAt).filter((gas): gas is bigint => gas !== undefined)
  // The gas of a run is tried first and fails; the answer is a limit the call was shown to succeed at, within 1.5 percent of one it failed at.
  expect(tries[0]).toBe(BARE_ESTIMATE)
  expect(tries).toContain(SEARCHED_ESTIMATE)
  expect(tries.filter((gas) => gas >= LEAST_THAT_RUNS).length).toBeGreaterThan(0)
  expect(tries.length).toBeLessThanOrEqual(8)
  const blocks = new Set(own.filter((call) => call.method === 'eth_estimateGas' || triedAt(call) !== undefined).map((call) => call.params[1]))
  expect([...blocks]).toHaveLength(1)

  // The page sends with the gas it was given, and the fixture chain mines it: the gas of a run, 36,104, is below what the call needs.
  const sending = request(where, 'eth_sendTransaction', [{ to: REGISTRAR, data: SET_NAME, gas: (asked as { result: string }).result }])
  await allowOnThisSite(app)
  await pressConfirm(await waitConfirm(app))
  expect(await sending).toMatchObject({ ok: true })
  const sent = parseTransaction(rpc.sends[rpc.sends.length - 1] as Hex)
  expect(sent.gas).toBe(SEARCHED_ESTIMATE)
  expect(sent.gas !== undefined && sent.gas >= LEAST_THAT_RUNS).toBe(true)

  expect(await confirmGone(app)).toBe(true)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS * 3)
