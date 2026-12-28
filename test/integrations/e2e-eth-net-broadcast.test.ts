// A site granted the broadcast group of ETH_NET_0_1 sends a transaction it signed, from a real page in the real shell, against a
// fixture JSON-RPC endpoint standing in for the execution server: the endpoint is asked once for each send, the page is answered
// the hash of the raw transaction, a send the endpoint already has answers the same hash, a nonce that is too low is checked
// against the receipt, and a send the endpoint refuses is the page's `invalid` and is not made again.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-eth-net-broadcast.test.ts
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { SEND_KNOWN, SEND_MINED, SEND_OUTRUN, SEND_REFUSED, hashOfRaw, startEthRpcFixture } from '../support/eth-rpc-fixture.js'
import type { RunningEthRpcFixture } from '../support/eth-rpc-fixture.js'
import { noNativeDialogs, questionGone, stubNativeDialogs } from '../support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { bytesOf, openSite, runCode, verifierListening } from './code-support.js'
import type { AppServer } from './code-support.js'

const RAW = '0x02f8b0018405f5e100'
const CODE = 'ETH_NET_0_1'
const sendOf = (raw: string): { fn: string, args: unknown[] } => ({ fn: 'sendRawTransaction', args: [bytesOf(Buffer.from(raw.slice(2), 'hex'))] })

let app: ElectronApplication
let chrome: Page
let fixture: RunningEthRpcFixture
const servers: AppServer[] = []

beforeAll(async () => {
  fixture = await startEthRpcFixture()
  const launched = await launchShell({ env: { ORIVON_TEST_ETH_FIXTURES: JSON.stringify({}), ORIVON_TEST_ETH_RPC: fixture.url } })
  app = launched.app
  chrome = launched.chrome
  await stubNativeDialogs(app)
  expect(await verifierListening(app)).toBe(true)
}, 120_000)

afterAll(async () => {
  await app.close().catch(() => {})
  await Promise.all(servers.map(async (server) => { await server.close() }))
  await fixture.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

it('[app:eth-net-0-1-broadcast-sends-once] a page granted the broadcast group sends a signed transaction to the endpoint once and is answered its hash; a transaction the endpoint has, or mined, answers the same, and a refusal is not sent again', async () => {
  const { site, view } = await openSite(app, chrome, 'eth-broadcast', [{ code: CODE, groups: ['read', 'broadcast'] }])
  servers.push(site)

  const first = await runCode(site, view, CODE, [sendOf(RAW)])
  expect(first.functions).toContain('sendRawTransaction')
  expect(first.steps).toEqual([{ ok: true, value: hashOfRaw(RAW) }])
  expect(fixture.sends).toEqual([RAW])

  const rest = await runCode(site, view, CODE, [sendOf(SEND_KNOWN), sendOf(SEND_MINED), sendOf(SEND_OUTRUN), sendOf(SEND_REFUSED), { fn: 'chainId' }])
  expect(rest.steps).toEqual([
    { ok: true, value: hashOfRaw(SEND_KNOWN) },
    { ok: true, value: hashOfRaw(SEND_MINED) },
    { ok: false, code: 'invalid' },
    { ok: false, code: 'invalid' },
    { ok: true, value: 1 }
  ])

  // Each transaction reached the endpoint once, whatever it answered; only a nonce that was too low asked after the receipt.
  expect(fixture.sends).toEqual([RAW, SEND_KNOWN, SEND_MINED, SEND_OUTRUN, SEND_REFUSED])
  expect(fixture.calls.filter((call) => call.method === 'eth_getTransactionReceipt').map((call) => call.params[0])).toEqual([hashOfRaw(SEND_MINED), hashOfRaw(SEND_OUTRUN)])
  expect(await questionGone(app)).toBe(true)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS * 2)
