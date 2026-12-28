// A web3:// file that a FlatDirectory keeps in EthStorage's blob storage opens, in the real shell, as a page that says EthStorage files are turned off
// in this browser, and asks no server for any piece: the web3:// package declares no network kind, and its EthStorage setting is off. What Ethereum
// holds of the file is read (it is how the page knows what it is), the pieces are not, and a path the directory refuses is still its own refusal.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/web3/e2e/e2e-web3-ethstorage.test.ts
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, runPhase } from '../../../../test/support/e2e-helpers.js'
import { assertNoElectronSurvivors, closeElectron, DEFAULT_ACTION_TIMEOUT_MS } from '../../../../test/support/launch-electron.mjs'
import { noNativeDialogs, stubNativeDialogs } from '../../../../test/support/question-support.js'
import { launchShell } from '../../../../test/support/qa-helpers.js'
import { findViewShowing } from '../../../../test/support/smoke-helpers.mjs'
import { ETHSTORAGE_SITE, startEthStorageChain } from './web3-ethstorage-chain.js'
import type { EthStorageChain } from './web3-ethstorage-chain.js'
import { probe, shownPage } from '../../../../test/integrations/protocol-serving-support.js'
import { originOf } from '../../../../test/integrations/web3-protocol-support.js'

const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 8 + DEFAULT_ACTION_TIMEOUT_MS * 30 + APP_CLOSE_RACE_MS * 2 + 300_000
const OFF = 'EthStorage files are turned off in this browser, so this file cannot be read.'

let chain: EthStorageChain
let app: ElectronApplication | undefined
beforeAll(async () => { chain = await startEthStorageChain() })
afterAll(async () => {
  if (app !== undefined) await closeElectron(app).catch(() => {})
  await chain.node.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

it('[app:web3-ethstorage-file-says-it-is-off] a file kept in EthStorage opens as a page that says EthStorage files are turned off in this browser, and no piece is asked of any server', async () => {
  await runPhase('web3-ethstorage', async (check) => {
    const launched = await launchShell({ env: { ORIVON_TEST_ETH_FIXTURES: JSON.stringify({}), ORIVON_TEST_ETH_RPC: chain.node.url } })
    app = launched.app
    const running = launched.app
    const chrome = launched.chrome
    await stubNativeDialogs(running)

    await clickAddressBarRetrying(chrome, `web3://${ETHSTORAGE_SITE}/`)
    const shown = await shownPage(running, chrome, `${originOf(ETHSTORAGE_SITE)}/`, 60_000)
    check(`the file's page says EthStorage files are turned off in this browser, and that the file cannot be read (${JSON.stringify(shown)})`, shown?.text.includes(OFF) === true)
    check(`what Ethereum holds of the file was read, and none of its pieces (${JSON.stringify(chain.asked)})`, chain.asked.some((call) => call === 'size(bytes)') && !chain.asked.some((call) => call.startsWith('getChunkHash')))

    const view = findViewShowing(running, chrome, `${originOf(ETHSTORAGE_SITE)}/`) as Page
    const file = await probe(view, '/index.html')
    check(`the same file by its path is a status that says it is not served, in plain words (${JSON.stringify([file.status, file.text, file.headers['content-type']])})`, file.status === 501 && file.text.includes(OFF) && (file.headers['content-type'] ?? '').startsWith('text/plain'))
    const refused = await probe(view, '/missing.html')
    check(`a path the directory refuses is its own refusal, not this one (${JSON.stringify([refused.status, refused.text])})`, refused.status === 502 && refused.text === 'The contract refused this request.')
    check('no native message box was opened', (await noNativeDialogs(running)).length === 0)
  })
}, TEST_TIMEOUT_MS)
