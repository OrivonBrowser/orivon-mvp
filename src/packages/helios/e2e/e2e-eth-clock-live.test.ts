// A `.eth` name on a computer whose clock is wrong, live and opt-in (ORIVON_LIVE_ETH=1; CI never sets it): the real light
// client in a build, the default servers, secure DNS on, no fixtures. The test build shifts the clock of the page Helios runs in
// as a wrong system clock would (lent to the package as `clockOffsetMs`). A build is what is proven here: the correction tells
// Helios apart by the frame its glue reads the time from, which only the built page script has. Needs the e2e build first, the IPFS node
// (node scripts/build/fetch-local-nodes.mjs) and the network.
//
//   ORIVON_LIVE_ETH=1 node scripts/build/build-e2e.mjs && ORIVON_LIVE_ETH=1 node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/helios/e2e/e2e-eth-clock-live.test.ts
import { afterAll, describe, expect, it } from 'vitest'
import type { ElectronApplication } from 'playwright'
import { assertNoElectronSurvivors, launchElectron, mainOutput } from '../../../../test/support/launch-electron.mjs'
import { activeTabInfo, findChrome, waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, waitForAddressBarStable } from '../../../../test/support/e2e-helpers.js'
import { TEST_VALUE_NAME } from '../integration/test-seam.js'
import { reportStatingTheClock } from './helios-page-support.js'

const LIVE = process.env['ORIVON_LIVE_ETH'] === '1'
/** A name whose website is on IPFS. */
const NAME = 'vitalik.eth'
const SYNC_WITHIN_MS = 150_000
const OPEN_WITHIN_MS = 120_000

describe.skipIf(!LIVE)('a .eth name on a computer whose clock is wrong, live', () => {
  afterAll(async () => {
    expect(await assertNoElectronSurvivors()).toEqual([])
  })

  it.each([
    ['3 minutes behind', -180_000, /Clock: 1[78]\d s behind the servers/],
    ['2 minutes ahead', 120_000, /Clock: 1[12]\d s ahead of the servers/]
  ])('opens with the clock %s, and a report says so', async (_label, offset, said) => {
    const app = await launchElectron({ appPath: '.', env: { ORIVON_ETH_LIGHT_CLIENT: 'on', ORIVON_SECURE_DNS: 'on', ORIVON_TEST_INTEGRATION_VALUES: JSON.stringify({ [TEST_VALUE_NAME]: JSON.stringify({ clockOffsetMs: offset }) }) } })
    try {
      await waitFor(() => app.windows().length === 2)
      const chrome = findChrome(app)
      await waitForAddressBarStable(chrome)
      // Opening the name starts the package's page, whose light client must then follow the chain.
      await clickAddressBarRetrying(chrome, NAME)
      const synced = await waitFor(() => /light client synced at block \d+/.test(mainOutput(app)), SYNC_WITHIN_MS)
      expect(synced, mainOutput(app).split('\n').filter((line) => /\[verifier\]|light client/.test(line)).slice(-30).join('\n')).toBe(true)
      await clickAddressBarRetrying(chrome, NAME)
      const opened = await waitFor(async () => {
        const tab = await activeTabInfo(chrome)
        return (tab.address ?? '').startsWith(`ipfs://${NAME}`) && await app.evaluate(({ webContents }, name) => webContents.getAllWebContents().some((contents) => !contents.isDestroyed() && contents.getURL().includes(name) && !contents.isLoading() && /vitalik/i.test(contents.getTitle())), NAME)
      }, OPEN_WITHIN_MS)
      const page = opened ? '' : await app.evaluate(async ({ webContents }, name) => await (webContents.getAllWebContents().find((c) => !c.isDestroyed() && c.getURL().includes(name))?.executeJavaScript('document.body.innerText') ?? 'no page'), NAME)
      expect(opened, `${JSON.stringify(await activeTabInfo(chrome))}\n${String(page)}`).toBe(true)
      expect(await reportStatingTheClock(app)).toMatch(said)
    } finally {
      await closeElectronApp(app, APP_CLOSE_RACE_MS)
    }
  }, SYNC_WITHIN_MS + OPEN_WITHIN_MS + 60_000)
})
