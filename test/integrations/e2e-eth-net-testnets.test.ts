// The Ethereum test networks behind Settings > Developer, in the real shell against fixture JSON-RPC endpoints standing in for the networks' nodes:
// with the setting off (as it starts) a read of Sepolia or Hoodi is answered `unavailable` and no endpoint is asked; switched on from the page,
// a read of Sepolia is answered by Sepolia's endpoint alone, saying it proved nothing and which network it is of, and a signed transaction
// reaches that endpoint once and mainnet's never; switched off again, the answers stop. A page names no network, so the reads are asked of the
// verifier as the wallet will ask them: through the test build's `ethRpc` hook.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-eth-net-testnets.test.ts
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { ACCOUNT, BALANCE, hashOfRaw, startEthRpcFixture } from '../support/eth-rpc-fixture.js'
import type { RunningEthRpcFixture } from '../support/eth-rpc-fixture.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { openSettings } from '../support/web3sites-kept-support.js'
import { verifierListening } from './code-support.js'
import type { EthNetwork, EthRpcReply } from '../../src/protocols/verifier-host/protocol.js'

const RAW = '0x02f8b0018405f5e100'
const OFF = { ok: false, failure: 'unavailable', reason: 'test networks are off' }
const ROW = '#row-developer-eth-testnets'
const TOGGLE = `${ROW} input[type=checkbox]`

let app: ElectronApplication
let chrome: Page
let mainnet: RunningEthRpcFixture
let sepolia: RunningEthRpcFixture

beforeAll(async () => {
  mainnet = await startEthRpcFixture()
  sepolia = await startEthRpcFixture()
  const launched = await launchShell({ env: { ORIVON_TEST_ETH_FIXTURES: JSON.stringify({}), ORIVON_TEST_ETH_RPC: `${mainnet.url},sepolia=${sepolia.url}` } })
  app = launched.app
  chrome = launched.chrome
  expect(await verifierListening(app)).toBe(true)
}, 120_000)

afterAll(async () => {
  await app.close().catch(() => {})
  await Promise.all([mainnet.close(), sepolia.close()])
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** A read on `network`, asked of the verifier host the way the wallet will. */
async function ask (network: EthNetwork, method: string, params: readonly unknown[]): Promise<EthRpcReply> {
  return await app.evaluate(async (_electron, request) => {
    const seam = (globalThis as { __orivonDevEthFixtures?: { ethRpc?: (network: string, method: string, params: readonly unknown[]) => Promise<unknown> } }).__orivonDevEthFixtures
    if (seam?.ethRpc === undefined) throw new Error('globalThis.__orivonDevEthFixtures.ethRpc is missing: run this against the e2e build (node scripts/build/build-e2e.mjs)')
    return await seam.ethRpc(request.network, request.method, request.params)
  }, { network, method, params }) as EthRpcReply
}

const methods = (fixture: RunningEthRpcFixture): string[] => fixture.calls.map((call) => call.method)

it('answers a read of a test network unavailable while the setting is off, as it starts, and asks no endpoint', async () => {
  const settings = await openSettings(app, chrome, '/developer')
  await settings.waitForSelector(ROW)
  expect(await settings.locator(ROW).innerText()).toContain('Ethereum test networks in the wallet (Sepolia, Hoodi)')
  expect(await settings.locator(TOGGLE).isChecked()).toBe(false)

  expect(await ask('sepolia', 'eth_getBalance', [ACCOUNT])).toEqual(OFF)
  expect(await ask('hoodi', 'eth_getBalance', [ACCOUNT])).toEqual(OFF)
  expect(await ask('sepolia', 'eth_sendRawTransaction', [RAW])).toEqual(OFF)
  expect(sepolia.calls, 'Sepolia\'s endpoint was never asked').toEqual([])

  // Mainnet is as it was: the endpoint of the plain form answers it, named or not.
  expect(await ask('mainnet', 'eth_getBalance', [ACCOUNT])).toEqual({ ok: true, result: BALANCE, answeredBy: { provider: 'fixture', proven: false } })
  expect(methods(mainnet)).toEqual(['eth_getBalance'])
}, QA_TEST_TIMEOUT_MS * 2)

it('answers from the network\'s own endpoint once the person switches the setting on, and from no other', async () => {
  const settings = await openSettings(app, chrome, '/developer')
  await settings.locator(`${ROW} .switch`).click()
  expect(await waitFor(async () => await settings.locator(TOGGLE).isChecked())).toBe(true)

  expect(await ask('sepolia', 'eth_getBalance', [ACCOUNT])).toEqual({ ok: true, result: BALANCE, answeredBy: { provider: 'fixture', proven: false, network: 'sepolia' } })
  expect(methods(sepolia)).toEqual(['eth_getBalance'])
  expect(methods(mainnet), 'a read of Sepolia reached mainnet\'s endpoint').toEqual(['eth_getBalance'])

  // Hoodi has no endpoint in this run and the light client is off in a test build, so it says why instead of reading another network.
  expect(await ask('hoodi', 'eth_getBalance', [ACCOUNT])).toMatchObject({ ok: false, failure: 'unavailable', reason: expect.stringContaining('Helios, the Ethereum light client, is switched off') })

  // A signed transaction of the test network reaches its endpoint once, and never mainnet's.
  expect(await ask('sepolia', 'eth_sendRawTransaction', [RAW])).toEqual({ ok: true, result: hashOfRaw(RAW), answeredBy: { provider: 'fixture', proven: false, network: 'sepolia' } })
  expect(sepolia.sends).toEqual([RAW])
  expect(mainnet.sends).toEqual([])
}, QA_TEST_TIMEOUT_MS * 2)

it('stops answering when the person switches the setting off again', async () => {
  const settings = await openSettings(app, chrome, '/developer')
  await settings.waitForSelector(ROW)
  expect(await settings.locator(TOGGLE).isChecked()).toBe(true)
  await settings.locator(`${ROW} .switch`).click()
  expect(await waitFor(async () => !(await settings.locator(TOGGLE).isChecked()))).toBe(true)

  const before = methods(sepolia).length
  expect(await ask('sepolia', 'eth_getBalance', [ACCOUNT])).toEqual(OFF)
  expect(await ask('sepolia', 'eth_sendRawTransaction', [RAW])).toEqual(OFF)
  expect(methods(sepolia).length).toBe(before)
  expect(sepolia.sends).toEqual([RAW])
}, QA_TEST_TIMEOUT_MS * 2)
