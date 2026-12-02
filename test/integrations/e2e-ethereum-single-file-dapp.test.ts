// A dApp written as one HTML file, with every script inline, works while it is connected to the wallet, on the first visit and after reloads. The file defines an inline function that
// asks the wallet to connect and another that revokes the connection, calls them from `onclick` attributes, listens for `accountsChanged` from an inline script, asks for its accounts
// from the same script when it starts, and adds one script of its own from a `blob:` address. A connected site is served exactly what it serves itself, so each of those runs on the
// document loaded after the connect as it did before it.
//
//   node scripts/build-e2e.mjs && node scripts/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-ethereum-single-file-dapp.test.ts
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { PHRASE } from '../../src/wallet/btc/tests/psbt-fixtures.js'
import { startEthRpcFixture } from '../support/eth-rpc-fixture.js'
import type { RunningEthRpcFixture } from '../support/eth-rpc-fixture.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { noNativeDialogs, questionGone, stubNativeDialogs } from '../support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS, visit } from '../support/qa-helpers.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { allowOnThisSite } from './ethereum-support.js'
import { startAppServer } from './use-support.js'
import type { AppServer } from './use-support.js'

const ADDRESS = '0x9858EfFD232B4033E47d90003D41EC34EcaEda94'

/** One file, nothing but inline script, an inline handler on each button and a `blob:` script the page adds. */
const PAGE = `<!doctype html><title>single file dapp</title><body>
<p id="status">starting</p><p id="events">none</p><p id="blob">pending</p><p id="revoked">no</p>
<button id="connect" onclick="connect()">Connect</button><button id="revoke" onclick="revoke()">Revoke</button>
<script>
  const text = (id, value) => { document.getElementById(id).textContent = value }
  const show = (accounts) => text('status', accounts.length === 0 ? 'disconnected' : 'connected ' + accounts[0])
  async function connect () { show(await ethereum.request({ method: 'eth_requestAccounts' })) }
  async function revoke () { await ethereum.request({ method: 'wallet_revokePermissions', params: [{ eth_accounts: {} }] }); text('revoked', 'yes') }
  ethereum.on('accountsChanged', (accounts) => text('events', 'accountsChanged ' + JSON.stringify(accounts)))
  ethereum.request({ method: 'eth_accounts' }).then(show)
  const own = document.createElement('script')
  own.src = URL.createObjectURL(new Blob(['document.getElementById("blob").textContent = "ran"'], { type: 'text/javascript' }))
  document.head.appendChild(own)
</script></body>`

let app: ElectronApplication
let chrome: Page
let rpc: RunningEthRpcFixture
let site: AppServer

beforeAll(async () => {
  rpc = await startEthRpcFixture()
  site = await startAppServer({ '/': { type: 'text/html; charset=utf-8', body: PAGE } })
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

/** What the page shows in one element, or '' while the document is changing under the read. */
const shown = async (view: Page, id: string): Promise<string> => await view.evaluate((target) => document.getElementById(target)?.textContent ?? '', id).catch(() => '')
const connected = async (view: Page): Promise<boolean> => (await shown(view, 'status')).toLowerCase() === `connected ${ADDRESS}`.toLowerCase()

it('[app:ethereum-single-file-dapp-runs-connected] a dApp that is one file of inline script, inline handlers and a blob: script asks the wallet, hears its events and runs on the first visit and on every reload of a connected site', async () => {
  const thrown: string[] = []
  const view = await visit(app, chrome, `${site.origin}/`)
  view.on('pageerror', (error) => { thrown.push(error.message) })

  // Not connected: its inline script asked for its accounts and was told none, and its own blob: script ran.
  expect(await waitFor(async () => await shown(view, 'status') === 'disconnected')).toBe(true)
  expect(await waitFor(async () => await shown(view, 'blob') === 'ran')).toBe(true)

  // The person presses the page's own button, an inline handler, and allows the site; the inline listener hears the connection.
  await view.click('#connect')
  await allowOnThisSite(app)
  expect({
    'the inline handler reached the wallet': await waitFor(async () => await connected(view)),
    'the inline listener heard the connection begin': await waitFor(async () => (await shown(view, 'events')).toLowerCase() === `accountsChanged ["${ADDRESS}"]`.toLowerCase())
  }).toEqual({ 'the inline handler reached the wallet': true, 'the inline listener heard the connection begin': true })

  // Reloaded while connected, twice: the same inline script asks again and is told the account with no question, and the blob: script runs. Then an inline handler of the reloaded
  // document reaches the wallet, and the inline listener hears the connection end. Every route is read before any is judged, so a document that stops some names each of them.
  const worked: Record<string, boolean> = {}
  for (let round = 1; round <= 2; round += 1) {
    await view.reload()
    worked[`reload ${String(round)}: the inline script asked the wallet`] = await waitFor(async () => await connected(view))
    worked[`reload ${String(round)}: the blob: script ran`] = await waitFor(async () => await shown(view, 'blob') === 'ran')
  }
  await view.click('#revoke')
  worked['the inline handler reached the wallet'] = await waitFor(async () => await shown(view, 'revoked') === 'yes')
  worked['the inline listener heard the connection end'] = await waitFor(async () => await shown(view, 'events') === 'accountsChanged []')
  expect(Object.entries(worked).filter(([, ran]) => !ran).map(([route]) => route), 'the routes the reloaded document stopped').toEqual([])

  expect(thrown).toEqual([])
  expect(await questionGone(app)).toBe(true)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS * 2)
