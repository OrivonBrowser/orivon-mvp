// The EthStorage files of a web3:// address are off until the person turns them on, in Settings, on the page of the row that serves web3://: the
// page of such a file says where to turn them on, nothing is asked of any server, and turned on the file opens from EthStorage's server, each piece
// checked against the hash Ethereum holds (the page's own KZG check, over a piece recorded from mainnet); turned off again it is the off page. The
// server is a stand-in on this machine that the shell reaches by its real name. The same sequence for a copy of the row that a site offers is in
// e2e-web3-protocol-parity.test.ts.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-web3-ethstorage-switch.test.ts
import type { ElectronApplication } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { integrationPrincipal } from '../../src/broker/policy/principal.js'
import { WEB3_DECLARATION_ID, WEB3_ORIGIN } from '../../src/packages/web3/integration/declaration.js'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, runPhase } from '../support/e2e-helpers.js'
import { startEthStorageServer } from '../support/ethstorage-server.js'
import type { EthStorageServer } from '../support/ethstorage-server.js'
import { assertNoElectronSurvivors, closeElectron, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { noNativeDialogs, stubNativeDialogs } from '../support/question-support.js'
import { launchShell } from '../support/qa-helpers.js'
import { startEthStorageChain } from '../support/web3-ethstorage-chain.js'
import type { EthStorageChain } from '../support/web3-ethstorage-chain.js'
import { ethstorageSwitchRun } from './ethstorage-switch-support.js'
import { WEB3_ROW_ID } from './web3-protocol-support.js'

const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 8 + DEFAULT_ACTION_TIMEOUT_MS * 40 + APP_CLOSE_RACE_MS * 2 + 300_000

let chain: EthStorageChain
let server: EthStorageServer
let app: ElectronApplication | undefined
beforeAll(async () => {
  chain = await startEthStorageChain()
  server = await startEthStorageServer()
})
afterAll(async () => {
  if (app !== undefined) await closeElectron(app).catch(() => {})
  await server?.close()
  await chain?.node.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

it('[app:web3-ethstorage-files-follow-their-switch] the row that serves web3:// reads EthStorage files only while the person has turned their switch on in Settings, and each piece it shows was checked against Ethereum', async () => {
  await runPhase('web3-ethstorage-switch', async (check) => {
    const launched = await launchShell({ env: { ORIVON_TEST_ETH_FIXTURES: JSON.stringify({}), ORIVON_TEST_ETH_RPC: chain.node.url, ...server.launch.env }, args: [...server.launch.args] })
    app = launched.app
    await stubNativeDialogs(launched.app)
    await ethstorageSwitchRun(launched.app, launched.chrome, WEB3_ROW_ID, integrationPrincipal(WEB3_ORIGIN, WEB3_DECLARATION_ID) ?? '', server, check)
    check('no native message box was opened', (await noNativeDialogs(launched.app)).length === 0)
  })
}, TEST_TIMEOUT_MS)
