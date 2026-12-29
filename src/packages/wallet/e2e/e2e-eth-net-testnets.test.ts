// The Ethereum test networks, in the real shell against fixture JSON-RPC endpoints standing in for the networks' nodes. Sepolia and Hoodi are the codes SEPOLIA_NET_0_1 and HOODI_NET_0_1
// (`browserOnly`: no page reads them), so the spec asks them as the browser's own code does, through the standards router as the browser principal, in the form the wallet reads with
// (`proof: 'with'`, the answer and whether the node proved it): a read of Sepolia is answered by Sepolia's endpoint alone, saying it proved nothing, and a signed transaction reaches that
// endpoint once; mainnet's endpoint is asked by a read of mainnet and never by one of Sepolia; Hoodi has no node in this run, so a read of it is `unavailable` and asks no endpoint.
// The setting under Settings > Developer is the wallet's: the router answers a test network's code whatever it says, and the wallet and the payments offer a test network only while it is on.
// That half is covered where it is made: `test/toolbar/e2e-wallet-popover.test.ts` ("offers the Ethereum networks only while test networks are on", the popover lists Mainnet alone with the setting
// off), `src/main/wallet/tests/wallet-summary.test.ts` (a test network named while it is off is read as mainnet), `src/main/payments/executors/tests/numbered-transfer.test.ts` ("test networks are
// off" refuses a test asset and a receipt) and `src/main/payments/tests/holdings.test.ts` (no holding of a test network while it is off). Here the person's own switch is what is read: off as a
// profile starts, on once switched, off again.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/wallet/e2e/e2e-eth-net-testnets.test.ts
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { assertNoElectronSurvivors } from '../../../../test/support/launch-electron.mjs'
import { ACCOUNT, BALANCE, hashOfRaw, startEthRpcFixture } from '../../../../test/support/eth-rpc-fixture.js'
import type { RunningEthRpcFixture } from '../../../../test/support/eth-rpc-fixture.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../../../../test/support/qa-helpers.js'
import { waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { openSettings } from '../../../../test/support/web3sites-kept-support.js'
import type { Routed, RoutedRequest } from '../../../main/dev/dev-integration-calls.js'

/** The signed transaction a page of the wallet would send, as the hexadecimal text the fixture records and as the bytes the code takes. */
const RAW = '0x02f8b0018405f5e100'
const ROW = '#row-developer-eth-testnets'
const TOGGLE = `${ROW} input[type=checkbox]`
/** The profile the wallet reads a network through: a read, in the form that says whether the node proved the answer. */
const READ = { fn: 'getBalance', args: [ACCOUNT], proof: 'with' } as const
const UNPROVEN = { ok: true, value: { value: BALANCE, proven: false } }

let app: ElectronApplication
let chrome: Page
let mainnet: RunningEthRpcFixture
let sepolia: RunningEthRpcFixture

beforeAll(async () => {
  mainnet = await startEthRpcFixture()
  sepolia = await startEthRpcFixture()
  const nodes = { ETH_NET_0_1: { endpoint: mainnet.url }, SEPOLIA_NET_0_1: { endpoint: sepolia.url } }
  const launched = await launchShell({ env: { ORIVON_TEST_ETH_FIXTURES: JSON.stringify({}), ORIVON_TEST_NODE_RPC: JSON.stringify(nodes) } })
  app = launched.app
  chrome = launched.chrome
  const ready = await waitFor(async () => await app.evaluate(() => typeof (globalThis as { __orivonDevIntegrationHosting?: { routed?: unknown } }).__orivonDevIntegrationHosting?.routed === 'function'), 60_000)
  expect(ready, 'the standards router has started (the test build\'s integration hosting seam)').toBe(true)
}, 120_000)

afterAll(async () => {
  await app.close().catch(() => {})
  await Promise.all([mainnet.close(), sepolia.close()])
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** A call of the standards router made as the browser, the way the wallet and the payments make theirs. An argument of the form `{ hex }` reaches the router as the bytes of that hexadecimal text. */
async function ask (code: string, call: { readonly fn: string, readonly args: readonly unknown[], readonly proof?: RoutedRequest['proof'] }): Promise<Routed> {
  return await app.evaluate(async (_electron, request) => {
    const seam = (globalThis as { __orivonDevIntegrationHosting?: { routed?: (request: unknown) => Promise<unknown> } }).__orivonDevIntegrationHosting
    if (seam?.routed === undefined) throw new Error('globalThis.__orivonDevIntegrationHosting.routed is missing: run this against the e2e build (node scripts/build/build-e2e.mjs)')
    const args = request.args.map((arg) => typeof arg === 'object' && arg !== null && 'hex' in arg ? Buffer.from(String((arg as { hex: string }).hex).slice(2), 'hex') : arg)
    return await seam.routed({ code: request.code, fn: request.fn, args, ...(request.proof === undefined ? {} : { proof: request.proof }) })
  }, { code, fn: call.fn, args: call.args, ...(call.proof === undefined ? {} : { proof: call.proof }) }) as Routed
}

const methods = (fixture: RunningEthRpcFixture): string[] => fixture.calls.map((call) => call.method)

it('offers the switch for the test networks, off as a profile starts', async () => {
  const settings = await openSettings(app, chrome, '/developer')
  await settings.waitForSelector(ROW)
  expect(await settings.locator(ROW).innerText()).toContain('Ethereum test networks in the wallet (Sepolia, Hoodi)')
  expect(await settings.locator(TOGGLE).isChecked()).toBe(false)
}, QA_TEST_TIMEOUT_MS * 2)

it('answers a read of Sepolia from Sepolia\'s own node, saying it proved nothing, and a read of mainnet from mainnet\'s alone', async () => {
  const sepoliaBefore = methods(sepolia).length
  const mainnetBefore = methods(mainnet).length

  expect(await ask('SEPOLIA_NET_0_1_READONLY', READ)).toMatchObject(UNPROVEN)
  expect(methods(sepolia).slice(sepoliaBefore), 'Sepolia\'s node was asked once').toEqual(['eth_getBalance'])
  expect(methods(mainnet).slice(mainnetBefore), 'a read of Sepolia reached mainnet\'s node').toEqual([])

  expect(await ask('ETH_NET_0_1_READONLY', READ)).toMatchObject(UNPROVEN)
  expect(methods(mainnet).slice(mainnetBefore), 'mainnet\'s node was asked once').toEqual(['eth_getBalance'])
  expect(methods(sepolia).slice(sepoliaBefore), 'a read of mainnet reached Sepolia\'s node').toEqual(['eth_getBalance'])
}, QA_TEST_TIMEOUT_MS * 2)

it('has no node for Hoodi in this run, so says unavailable instead of reading another network', async () => {
  const sepoliaBefore = methods(sepolia).length
  const mainnetBefore = methods(mainnet).length
  expect(await ask('HOODI_NET_0_1_READONLY', READ)).toMatchObject({ ok: false, code: 'unavailable' })
  expect(await ask('HOODI_NET_0_1', { fn: 'sendRawTransaction', args: [{ hex: RAW }] })).toMatchObject({ ok: false, code: 'unavailable' })
  expect(methods(sepolia).length, 'a read of Hoodi reached Sepolia\'s node').toBe(sepoliaBefore)
  expect(methods(mainnet).length, 'a read of Hoodi reached mainnet\'s node').toBe(mainnetBefore)
  expect(sepolia.sends).toEqual([])
  expect(mainnet.sends).toEqual([])
}, QA_TEST_TIMEOUT_MS * 2)

it('sends a signed transaction of Sepolia to Sepolia\'s node once, and never to mainnet\'s', async () => {
  expect(await ask('SEPOLIA_NET_0_1', { fn: 'sendRawTransaction', args: [{ hex: RAW }] })).toMatchObject({ ok: true, value: hashOfRaw(RAW) })
  expect(sepolia.sends).toEqual([RAW])
  expect(mainnet.sends).toEqual([])
}, QA_TEST_TIMEOUT_MS * 2)

it('keeps the person\'s switch for the test networks: on once switched on, off again once switched off', async () => {
  const settings = await openSettings(app, chrome, '/developer')
  await settings.waitForSelector(ROW)
  expect(await settings.locator(TOGGLE).isChecked()).toBe(false)
  await settings.locator(`${ROW} .switch`).click()
  expect(await waitFor(async () => await settings.locator(TOGGLE).isChecked())).toBe(true)

  // The router is not the setting's reader: the wallet is, so the same read is answered with the setting on as with it off.
  expect(await ask('SEPOLIA_NET_0_1_READONLY', READ)).toMatchObject(UNPROVEN)

  await settings.locator(`${ROW} .switch`).click()
  expect(await waitFor(async () => !(await settings.locator(TOGGLE).isChecked()))).toBe(true)
}, QA_TEST_TIMEOUT_MS * 2)
