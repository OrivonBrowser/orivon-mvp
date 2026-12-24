// A page load leaves one line in the main process's log saying which steps it had and when each ran, and the line holds neither the name
// that was opened nor the content id it led to.
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication } from 'playwright'
import { ipfsGatewayEnv, startNamedGateway } from '../../../../test/support/ipfs-gateway-names.js'
import { assertNoElectronSurvivors, launchElectron, mainOutput, DEFAULT_ACTION_TIMEOUT_MS } from '../../../../test/support/launch-electron.mjs'
import { activeTabInfo, findChrome, HERMETIC_RESOLVER, waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, runPhase, waitForAddressBarStable, shellWindowCount } from '../../../../test/support/e2e-helpers.js'

const LOAD_TIMEOUT_MS = 90_000
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS + DEFAULT_ACTION_TIMEOUT_MS * 4 + APP_CLOSE_RACE_MS * 2 + LOAD_TIMEOUT_MS
const NAME = 'timedsite.eth'

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const loadLines = (app: ElectronApplication): string[] => mainOutput(app).split('\n').filter((line) => line.includes('[verifier] load '))

it('writes one line for a page load, with its stages and times and nothing of what was opened', async () => {
  await runPhase('load-line', async (check) => {
    const gateway = await startNamedGateway({ timed: { 'index.html': '<!doctype html><title>timed page</title><body>timed page</body>' } })
    const cid = gateway.roots['timed']!
    let running: ElectronApplication | undefined
    try {
      running = await launchElectron({
        appPath: '.',
        args: [HERMETIC_RESOLVER],
        env: { ORIVON_TEST_ETH_FIXTURES: JSON.stringify({ [NAME]: { contenthash: `ipfs://${cid}` } }), ...ipfsGatewayEnv(gateway), ORIVON_TEST_DOH: `${gateway.url}/dns-query` }
      })
      const app = running
      await waitFor(async () => await shellWindowCount(app) === 2)
      const chrome = findChrome(app)
      await waitForAddressBarStable(chrome)
      await clickAddressBarRetrying(chrome, NAME)
      check('the site loads', await waitFor(async () => String((await activeTabInfo(chrome)).title) === 'timed page', LOAD_TIMEOUT_MS))
      check('a line is written for the load', await waitFor(async () => loadLines(app).length > 0, DEFAULT_ACTION_TIMEOUT_MS))
      const lines = loadLines(app)
      check(`exactly one (${JSON.stringify(lines)})`, lines.length === 1)
      check('it says how long it took and when the content was read', /\[verifier\] load loaded in \d+ ms: .*content [^;]* \d+-\d+/.test(lines[0] ?? ''), lines[0])
      check('and nothing of what was opened', !lines.some((line) => line.includes('timedsite') || line.includes(cid) || line.includes('bafy')), lines[0])
    } finally {
      if (running !== undefined) await closeElectronApp(running)
      await gateway.close()
    }
  })
}, TEST_TIMEOUT_MS)
