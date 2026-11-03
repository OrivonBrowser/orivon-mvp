// What a dApp does with `window.ethereum` after it connects: reads the chain through the wallet, and follows the connection with the
// events EIP-1193 defines. Reads go to the browser's Ethereum network code under the grant the connect gave, and the chain is a JSON-RPC
// fixture; events come from a long poll main ends itself, so a connection turned off in the site info, or by the page, is heard by the
// page's listeners and by no other page's.
//
//   node scripts/build-e2e.mjs && node scripts/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-ethereum-events.test.ts
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { PHRASE } from '../../src/wallet/btc/tests/psbt-fixtures.js'
import { ACCOUNT, ANSWER, BALANCE, BLOCK_HASH, CODE, HEAD, NONCE, PLAIN_CALL, REVERTING_CALL, REVERT_DATA, SEND_MINED, hashOfRaw, startEthRpcFixture } from '../support/eth-rpc-fixture.js'
import type { RunningEthRpcFixture } from '../support/eth-rpc-fixture.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { noNativeDialogs, questionGone, stubNativeDialogs } from '../support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS, visit } from '../support/qa-helpers.js'
import { request, refused } from './ethereum-support.js'
import type { Dapp } from './ethereum-support.js'
import { connectDapp, heard, heardAccounts, listen } from './ethereum-events-support.js'
import { closeSiteInfo, openSiteInfo, startAppServer } from './use-support.js'
import type { AppServer } from './use-support.js'

const ADDRESS = '0x9858EfFD232B4033E47d90003D41EC34EcaEda94'

let app: ElectronApplication
let chrome: Page
let rpc: RunningEthRpcFixture
const servers: AppServer[] = []

beforeAll(async () => {
  rpc = await startEthRpcFixture()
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

const connect = async (where: Dapp): Promise<void> => { await connectDapp(app, where, ADDRESS) }

it('[app:ethereum-reads-after-connect] answers 4100 to a read before the connect, and after it reads the chain as a node answers, under the connect\'s own grant, until the connection is revoked', async () => {
  const where = await dapp()
  const before = rpc.calls.length
  for (const [method, params] of [['eth_blockNumber', []], ['eth_getBalance', [ACCOUNT, 'latest']], ['eth_call', [{ to: ACCOUNT, data: PLAIN_CALL }, 'latest']], ['eth_getLogs', [{}]]] as const) {
    expect(await request(where, method, params), method).toEqual(refused(4100))
  }
  expect(await questionGone(app)).toBe(true)
  expect(rpc.calls).toHaveLength(before)

  await connect(where)
  const answers: Array<[string, unknown[], unknown]> = [
    ['eth_blockNumber', [], HEAD],
    ['eth_getBalance', [ACCOUNT, 'latest'], BALANCE],
    ['eth_getTransactionCount', [ACCOUNT, 'pending'], NONCE],
    ['eth_getCode', [ACCOUNT], CODE],
    ['eth_call', [{ to: ACCOUNT, data: PLAIN_CALL }, 'latest'], ANSWER],
    ['eth_estimateGas', [{ to: ACCOUNT, value: '0x1' }], '0x5208'],
    ['eth_gasPrice', [], '0x3b9aca00'],
    ['eth_maxPriorityFeePerGas', [], '0x59682f00'],
    ['eth_getTransactionByHash', [BLOCK_HASH], null],
    ['eth_getTransactionReceipt', [BLOCK_HASH], null],
    ['eth_getLogs', [{ fromBlock: '0x1', toBlock: '0x2', address: ACCOUNT }], []]
  ]
  for (const [method, params, result] of answers) expect(await request(where, method, params), method).toEqual({ ok: true, result })
  expect(await questionGone(app), 'a read asks nothing').toBe(true)

  const block = await request(where, 'eth_getBlockByNumber', ['latest', false])
  expect(block).toMatchObject({ ok: true, result: { number: HEAD, hash: BLOCK_HASH, transactions: [] } })
  const receipt = await request(where, 'eth_getTransactionReceipt', [hashOfRaw(SEND_MINED)])
  expect(receipt).toMatchObject({ ok: true, result: { blockNumber: HEAD, status: '0x1', gasUsed: '0x5208' } })

  // A revert reaches the dApp as the error a node gives, with the data its library decodes the reason from.
  expect(await request(where, 'eth_call', [{ to: ACCOUNT, data: REVERTING_CALL }, 'latest'])).toEqual({ ok: false, code: 3, message: 'execution reverted', data: REVERT_DATA })
  // A range past the module's limit is -32005, a malformed request -32602, a method the module has no function for -32601.
  expect(await request(where, 'eth_getLogs', [{ fromBlock: '0x0', toBlock: '0x1000' }])).toEqual(refused(-32005))
  expect(await request(where, 'eth_getBalance', ['not an address'])).toEqual(refused(-32602))
  expect(await request(where, 'eth_getStorageAt', [ACCOUNT, '0x0'])).toEqual(refused(-32601))

  const methods = rpc.calls.slice(before).map((call) => call.method)
  for (const method of ['eth_blockNumber', 'eth_getBalance', 'eth_getTransactionCount', 'eth_getCode', 'eth_call', 'eth_estimateGas', 'eth_gasPrice', 'eth_getLogs']) expect(methods, method).toContain(method)

  expect(await request(where, 'wallet_revokePermissions', [{ eth_accounts: {} }])).toEqual({ ok: true, result: null })
  const after = rpc.calls.length
  expect(await request(where, 'eth_blockNumber')).toEqual(refused(4100))
  expect(await request(where, 'eth_getBalance', [ACCOUNT, 'latest'])).toEqual(refused(4100))
  expect(rpc.calls, 'a revoked connection reads nothing').toHaveLength(after)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS * 2)

it('[app:ethereum-events-follow-revoke] tells the page\'s listeners accountsChanged([]) when the connection is turned off in the site info, and the address again when it is turned back on', async () => {
  const where = await dapp()
  await listen(where)
  await connect(where)
  expect(await request(where, 'eth_accounts')).toEqual({ ok: true, result: [ADDRESS] })

  const popup = await openSiteInfo(app, chrome)
  await popup.click('#uses-summary')
  await popup.waitForSelector('#uses-list')
  const row = '.use-row[data-code="ETH_0_1"][data-group="addresses"]'
  await popup.click(`${row} .switch`)
  await popup.waitForSelector(`${row}.off`)
  await closeSiteInfo(app, popup)

  const off = await heardAccounts(where, [])
  expect(await request(where, 'eth_accounts'), 'the page that was told is right').toEqual({ ok: true, result: [] })
  expect(await request(where, 'eth_blockNumber'), 'and the reads stopped with the connection').toEqual(refused(4100))

  await chrome.waitForTimeout(400)
  const again = await openSiteInfo(app, chrome)
  await again.click('#uses-summary')
  await again.waitForSelector('#uses-list')
  await again.click(`${row} .switch`)
  await again.waitForSelector(`${row}:not(.off)`)
  await closeSiteInfo(app, again)

  expect(await heardAccounts(where, [ADDRESS]), 'the address is heard again after the switch went back on').toBeGreaterThan(off)
  expect(await request(where, 'eth_accounts')).toEqual({ ok: true, result: [ADDRESS] })
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS * 2)

it('[app:ethereum-events-follow-revoke] tells the page\'s listeners accountsChanged([]) when the page revokes its own connection', async () => {
  const where = await dapp()
  await listen(where)
  await connect(where)

  expect(await request(where, 'wallet_revokePermissions', [{ eth_accounts: {} }])).toEqual({ ok: true, result: null })

  await heardAccounts(where, [])
  expect((await heard(where)).filter((event) => event.name === 'chainChanged')).toEqual([])
  expect(await request(where, 'eth_accounts')).toEqual({ ok: true, result: [] })
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS * 2)
