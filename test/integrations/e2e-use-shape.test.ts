// A call through a handle is checked against the shape its standard gives the function before anything is routed: the wrong type
// of argument, a missing or an extra one, a string or bytes past their bound and an object with a field the standard does not
// name all reject with `invalid`, and the fixture endpoint behind the provider logs no request for any of them. A call of the
// right shape in the same page reaches it, so the empty log is the check's doing and not a quiet endpoint.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-use-shape.test.ts
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { ACCOUNT, CONTRACT, startEthRpcFixture } from '../support/eth-rpc-fixture.js'
import type { RunningEthRpcFixture } from '../support/eth-rpc-fixture.js'
import { noNativeDialogs, stubNativeDialogs } from '../support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { openSite, runCode, verifierListening } from './code-support.js'
import type { AppServer } from './code-support.js'

const CODE = 'ETH_NET_0_1_READONLY'
/** One byte over the 128 KiB a call's data may hold. */
const OVER_THE_BOUND = 128 * 1024 + 1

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

it('[app:use-call-shape-checked] a call whose arguments do not have the shape the standard gives the function rejects invalid before the provider is asked', async () => {
  const { site, view } = await openSite(app, chrome, 'call-shape', [{ code: CODE, groups: ['read'] }])
  servers.push(site)

  // The same page reaches the endpoint with a call of the right shape, so a request that never arrives is the check's doing.
  const control = await runCode(site, view, CODE, [{ fn: 'getBalance', args: [ACCOUNT] }])
  expect(control.steps).toEqual([{ ok: true, value: '0xde0b6b3a7640000' }])
  const before = fixture.calls.length
  expect(before).toBeGreaterThan(0)

  const run = await runCode(site, view, CODE, [
    { fn: 'getBalance', args: [5] },
    { fn: 'getBalance', args: [] },
    { fn: 'getBalance', args: [ACCOUNT, 'latest', 'one argument too many'] },
    { fn: 'getBalance', args: [`0x${'a'.repeat(60)}`] },
    { fn: 'chainId', args: [1] },
    { fn: 'call', args: [{ to: CONTRACT, data: 'a string, not bytes' }] },
    { fn: 'call', args: [{ to: CONTRACT, nonsense: 1 }] },
    { fn: 'call', args: [{ to: CONTRACT, data: { $hex: '00'.repeat(OVER_THE_BOUND) } }] },
    { fn: 'call', args: [{ to: CONTRACT }, 'latest', { ccipRead: 'yes' }] },
    { fn: 'getLogs', args: ['not a filter'] }
  ])
  expect(run.steps).toEqual(run.steps.map(() => ({ ok: false, code: 'invalid' })))
  expect(run.steps).toHaveLength(10)
  expect(fixture.calls).toHaveLength(before)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)
