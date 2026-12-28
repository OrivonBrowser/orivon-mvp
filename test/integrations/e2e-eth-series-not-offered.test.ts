// What a page is given of ETH_0_1 through orivon.use, from a real page in the real shell: no page is offered the signing of a series, whichever groups of the code it holds, and the series group it
// can be given is answered by the browser itself. The chain is a small one on loopback that takes the transactions a wallet sends (test/support/series-chain-fixture.ts), so that nothing was sent can be read;
// the Account holds the published BIP-39 test phrase.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-eth-series-not-offered.test.ts
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { PHRASE } from '../../src/packages/coin-lib/btc/tests/psbt-fixtures.js'
import { confirmGone } from '../support/confirm-support.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { stubNativeDialogs } from '../support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { startSeriesChain } from '../support/series-chain-fixture.js'
import type { RunningSeriesChain } from '../support/series-chain-fixture.js'
import { openSite, runCode, verifierListening } from './code-support.js'
import type { AppServer, CodeRun } from './code-support.js'

let app: ElectronApplication
let chrome: Page
let chain: RunningSeriesChain
const servers: AppServer[] = []

beforeAll(async () => {
  chain = await startSeriesChain()
  const launched = await launchShell({ env: { ORIVON_TEST_WALLET_MNEMONIC: PHRASE, ORIVON_TEST_ETH_FIXTURES: JSON.stringify({}), ORIVON_TEST_ETH_RPC: chain.url } })
  app = launched.app
  chrome = launched.chrome
  await stubNativeDialogs(app)
  expect(await verifierListening(app)).toBe(true)
}, 120_000)

afterAll(async () => {
  await closeElectron(app).catch(() => {})
  await Promise.all(servers.map(async (server) => { await server.close() }))
  await chain?.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const steps = (run: CodeRun): Array<{ ok: boolean, value?: unknown, code?: string }> => run.steps as Array<{ ok: boolean, value?: unknown, code?: string }>

it('[app:eth-0-1-series-signing-is-not-offered-to-a-page] [app:eth-0-1-series-group-is-answered-by-the-browser] gives no page the signing of a series, whichever groups of ETH_0_1 it holds, and answers the series group it can be given', async () => {
  const groups = ['addresses', 'sign', 'series']
  const opened = await openSite(app, chrome, 'eth-series-not-offered', [{ code: 'ETH_0_1', groups }])
  servers.push(opened.site)
  const wallet = { server: opened.site, view: opened.view, groups }
  const handle = await runCode(wallet.server, wallet.view, 'ETH_0_1', [
    { fn: 'signTransactions', args: [[]] },
    { fn: 'sendSeries', args: [{ chainId: 1, steps: [] }] },
    { fn: 'seriesStatus', args: ['0'] },
    { fn: 'seriesCancel', args: ['0'] }
  ], { groups: wallet.groups })
  expect(handle.functions).toContain('signMessage')
  expect(handle.functions).toEqual(expect.arrayContaining(['sendSeries', 'seriesStatus', 'seriesCancel']))
  expect(handle.functions).not.toContain('signTransactions')
  expect(steps(handle).map((step) => step.ok ? step.value : step.code)).toEqual(['absent', 'invalid', null, false])
  expect(await confirmGone(app)).toBe(true)
  expect(chain.sent).toEqual([])
}, QA_TEST_TIMEOUT_MS)
