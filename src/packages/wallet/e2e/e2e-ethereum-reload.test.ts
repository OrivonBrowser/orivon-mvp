// A dApp that is connected to the wallet loads again when it is reloaded. The page is built the way a server-rendered dApp is: the document carries an inline script that
// defines the state the client reads when it starts, and the client is one external script (viem over `window.ethereum`, bundled for the page) that throws when that state
// is missing, as a framework's hydration does. The first load, the connect, and the reload that follows: the document draws, the inline script runs, the client reads its
// account again with no question, and nothing is thrown. A connected site is served exactly what it serves itself, so the site's own inline script runs.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/wallet/e2e/e2e-ethereum-reload.test.ts
import { fileURLToPath } from 'node:url'
import esbuild from 'esbuild'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { PHRASE } from '../../../wallet/btc/tests/psbt-fixtures.js'
import { startEthRpcFixture } from '../../../../test/support/eth-rpc-fixture.js'
import type { RunningEthRpcFixture } from '../../../../test/support/eth-rpc-fixture.js'
import { assertNoElectronSurvivors, closeElectron } from '../../../../test/support/launch-electron.mjs'
import { noNativeDialogs, questionGone, stubNativeDialogs } from '../../../../test/support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS, visit } from '../../../../test/support/qa-helpers.js'
import { waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { allowOnThisSite, waitForEthereumProvider } from '../../../../test/integrations/ethereum-support.js'
import { startAppServer } from '../../../../test/integrations/use-support.js'
import type { AppServer } from '../../../../test/integrations/use-support.js'

const ADDRESS = '0x9858EfFD232B4033E47d90003D41EC34EcaEda94'
const REPOSITORY = fileURLToPath(new URL('../..', import.meta.url))

/** What a framework's client does on start: read the state the server's inline script defined (a TypeError when it did not run), find the wallet by EIP-6963, ask it for its accounts. */
const CLIENT_SOURCE = `
import { createWalletClient, custom } from 'viem'
import { mainnet } from 'viem/chains'

const root = document.getElementById('root')
const status = document.getElementById('status')
const hydration = window.$_TSR.router.ready
const found = []
window.addEventListener('eip6963:announceProvider', (event) => { found.push(event.detail.provider) })
window.dispatchEvent(new Event('eip6963:requestProvider'))
const client = createWalletClient({ chain: mainnet, transport: custom(found[0] ?? window.ethereum) })
const show = (addresses) => { status.textContent = addresses.length === 0 ? 'disconnected' : 'connected ' + addresses[0] }
document.getElementById('connect').addEventListener('click', () => { client.requestAddresses().then(show) })
root.dataset.hydrated = hydration ? 'yes' : 'no'
client.getAddresses().then(show)
`

let app: ElectronApplication
let chrome: Page
let rpc: RunningEthRpcFixture
let site: AppServer

beforeAll(async () => {
  rpc = await startEthRpcFixture()
  const built = await esbuild.build({ stdin: { contents: CLIENT_SOURCE, resolveDir: REPOSITORY, loader: 'js' }, bundle: true, format: 'iife', platform: 'browser', write: false, minify: true, logLevel: 'silent' })
  const client = built.outputFiles[0]?.text ?? ''
  site = await startAppServer({
    '/': {
      type: 'text/html; charset=utf-8',
      body: '<!doctype html><title>dapp</title><body><div id="root">loading</div><button id="connect">Connect</button><p id="status">starting</p><script>self.$_TSR = { router: { ready: true } }</script><script src="/client.js"></script></body>'
    },
    '/client.js': { type: 'text/javascript', body: client }
  })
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

const statusOf = async (view: Page): Promise<string> => await view.evaluate(() => document.getElementById('status')?.textContent ?? '')
const drew = async (view: Page): Promise<boolean> => await view.evaluate(() => document.getElementById('root')?.dataset['hydrated'] === 'yes')

it('[app:ethereum-reload-connected-dapp-renders] a dApp connected to the wallet draws again when it is reloaded, with its own inline script run and its account read with no question', async () => {
  await waitForEthereumProvider(app, chrome)
  const view = await visit(app, chrome, `${site.origin}/`)
  const thrown: string[] = []
  view.on('pageerror', (error) => { thrown.push(error.message) })

  // Not connected: the page draws and reads no account.
  expect(await waitFor(async () => await drew(view))).toBe(true)
  expect(await waitFor(async () => await statusOf(view) === 'disconnected')).toBe(true)

  // The person connects through the page's own button and allows it.
  await view.click('#connect')
  await allowOnThisSite(app)
  expect(await waitFor(async () => (await statusOf(view)).toLowerCase() === `connected ${ADDRESS}`.toLowerCase())).toBe(true)

  // Reloaded while connected: the site's inline script ran, the page drew, and the wallet answered the account it was given without asking again.
  for (let round = 0; round < 2; round += 1) {
    await view.reload()
    expect(await waitFor(async () => await drew(view))).toBe(true)
    expect(await waitFor(async () => (await statusOf(view)).toLowerCase() === `connected ${ADDRESS}`.toLowerCase())).toBe(true)
    expect(await view.evaluate(() => (window as unknown as { $_TSR?: unknown }).$_TSR !== undefined)).toBe(true)
  }
  expect(thrown).toEqual([])
  expect(await questionGone(app)).toBe(true)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS * 2)
