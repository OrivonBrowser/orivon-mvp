// `window.ethereum` on a wallet whose Ethereum reads answer another chain than mainnet (a chain on loopback that answers as Sepolia): a page is told the chain
// the wallet sends on, a switch to it changes nothing and a switch to any other is refused, a batch of calls and the capabilities are for that chain, and a
// listener hears chainChanged when the wallet moves to another network. The Account holds the published BIP-39 test phrase.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/wallet/e2e/e2e-ethereum-chain.test.ts
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { PHRASE } from '../../../wallet/btc/tests/psbt-fixtures.js'
import { confirmGone, pressReject, waitConfirm } from '../../../../test/support/confirm-support.js'
import { assertNoElectronSurvivors, closeElectron } from '../../../../test/support/launch-electron.mjs'
import { answerAndRead, noNativeDialogs, questionGone, stubNativeDialogs } from '../../../../test/support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS, visit } from '../../../../test/support/qa-helpers.js'
import { startSeriesChain } from '../../../../test/support/series-chain-fixture.js'
import type { RunningSeriesChain } from '../../../../test/support/series-chain-fixture.js'
import { waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { refused, request } from '../../../../test/integrations/ethereum-support.js'
import type { Dapp } from '../../../../test/integrations/ethereum-support.js'
import { connectDapp, heard, listen } from '../../../../test/integrations/ethereum-events-support.js'
import { WALLET_ADDRESS } from '../../../../test/integrations/ethfs-support.js'
import { startAppServer } from '../../../../test/integrations/use-support.js'
import type { AppServer } from '../../../../test/integrations/use-support.js'

const SEPOLIA = 11_155_111
const TARGET = '0x00000000000000000000000000000000000000c1'
const atomic = { atomic: { status: 'unsupported' } }

let app: ElectronApplication
let chrome: Page
let chain: RunningSeriesChain
/** The chain the node answers to `eth_chainId` now: a spec moves the wallet to another network by changing it. */
let answering = SEPOLIA
const servers: AppServer[] = []

beforeAll(async () => {
  chain = await startSeriesChain({ chainId: SEPOLIA, handle: (call) => call.method === 'eth_chainId' ? { result: `0x${answering.toString(16)}` } : undefined })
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

async function dapp (): Promise<Dapp> {
  const server = await startAppServer({ '/': { type: 'text/html; charset=utf-8', body: '<!doctype html><title>dapp</title><body>dapp</body>' } })
  servers.push(server)
  return { server, view: await visit(app, chrome, `${server.origin}/`) }
}

const batch = (chainId: string): unknown[] => [{ version: '2.0.0', from: WALLET_ADDRESS, chainId, atomicRequired: false, calls: [{ to: TARGET, data: '0x0102beef' }] }]

it('[app:ethereum-chain-is-the-wallets-network] [app:ethereum-chain-switch-refused-off-the-wallets-chain] tells a page the chain the wallet is on, Sepolia here, connected or not, and holds every request that names a chain against it', async () => {
  answering = SEPOLIA
  const where = await dapp()

  expect(await request(where, 'eth_chainId')).toEqual({ ok: true, result: '0xaa36a7' })
  expect(await request(where, 'net_version')).toEqual({ ok: true, result: '11155111' })
  expect(await questionGone(app)).toBe(true)

  await connectDapp(app, where, WALLET_ADDRESS)
  expect(await request(where, 'eth_chainId')).toEqual({ ok: true, result: '0xaa36a7' })
  expect(await request(where, 'wallet_switchEthereumChain', [{ chainId: '0xaa36a7' }])).toEqual({ ok: true, result: null })
  expect(await request(where, 'wallet_switchEthereumChain', [{ chainId: '0x1' }])).toEqual(refused(4902))
  expect(await request(where, 'wallet_switchEthereumChain', [{ chainId: '0x89' }])).toEqual(refused(4902))
  expect(await request(where, 'eth_chainId'), 'a switch changes nothing').toEqual({ ok: true, result: '0xaa36a7' })

  expect(await request(where, 'wallet_getCapabilities', [WALLET_ADDRESS])).toEqual({ ok: true, result: { '0xaa36a7': atomic } })
  expect(await request(where, 'wallet_getCapabilities', [WALLET_ADDRESS, ['0x1', '0xaa36a7']])).toEqual({ ok: true, result: { '0xaa36a7': atomic } })
  expect(await request(where, 'wallet_getCapabilities', [WALLET_ADDRESS, ['0x1']])).toEqual({ ok: true, result: {} })
  expect(await request(where, 'eth_call', [{ to: TARGET, chainId: '0x1' }, 'latest'])).toEqual(refused(-32602))
  expect(await request(where, 'wallet_sendCalls', batch('0x1'))).toEqual(refused(5710))
  expect(await questionGone(app)).toBe(true)

  // A batch that names the wallet's own chain gets past the chain check: it is asked of the person, who rejects it, and nothing is sent.
  const sent = chain.sent.length
  const pending = request(where, 'wallet_sendCalls', batch('0xaa36a7'))
  await answerAndRead(app, 'Allow on this site')
  await pressReject(await waitConfirm(app))
  expect(await waitFor(async () => await confirmGone(app), 20_000), 'the sheet is gone').toBe(true)
  expect(await pending).toEqual(refused(4001))
  expect(chain.sent.length).toBe(sent)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('[app:ethereum-chain-is-the-wallets-network] tells the page\'s listeners chainChanged with the new chain when the wallet moves to another network, and the page then reads it', async () => {
  answering = SEPOLIA
  const where = await dapp()
  await listen(where)
  await connectDapp(app, where, WALLET_ADDRESS)
  expect(await request(where, 'eth_chainId')).toEqual({ ok: true, result: '0xaa36a7' })
  expect((await heard(where)).filter((event) => event.name === 'chainChanged')).toEqual([])

  answering = 1
  // The wait reads the wallet's chain again every few seconds, behind the few seconds one read serves.
  expect(await waitFor(async () => (await heard(where)).some((event) => event.name === 'chainChanged' && event.value === '0x1'), 45_000), 'the page heard chainChanged 0x1').toBe(true)
  expect(await request(where, 'eth_chainId')).toEqual({ ok: true, result: '0x1' })
  expect(await request(where, 'wallet_switchEthereumChain', [{ chainId: '0xaa36a7' }])).toEqual(refused(4902))
  expect(await request(where, 'wallet_switchEthereumChain', [{ chainId: '0x1' }])).toEqual({ ok: true, result: null })
  expect(await noNativeDialogs(app)).toEqual([])
  answering = SEPOLIA
}, QA_TEST_TIMEOUT_MS * 2)
