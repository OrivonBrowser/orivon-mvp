// A `.eth` name on a computer whose clock is wrong, live and opt-in (ORIVON_LIVE_ETH=1; CI never sets it): the real light
// client in a build, the default servers, secure DNS on, no fixtures. The test build shifts the clock of the page Helios runs in
// as a wrong system clock would (lent to the package as `clockOffsetMs`). A build is what is proven here: the correction tells
// Helios apart by the frame its glue reads the time from, which only the built page script has. Needs the e2e build first, the IPFS node
// (node scripts/build/fetch-local-nodes.mjs) and the network.
//
//   ORIVON_LIVE_ETH=1 node scripts/build/build-e2e.mjs && ORIVON_LIVE_ETH=1 node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/helios/e2e/e2e-eth-clock-live.test.ts
import { afterAll, describe, expect, it } from 'vitest'
import type { ElectronApplication } from 'playwright'
import { assertNoElectronSurvivors, launchElectron } from '../../../../test/support/launch-electron.mjs'
import { REAL_IPFS_NODE } from '../../../../test/support/launch-env.mjs'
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
    // The answers are off because they stand a fixture in for the public gateways, which no real site opens through.
    const app = await launchElectron({ appPath: '.', env: { ...REAL_IPFS_NODE, ORIVON_TEST_PROVIDER_ANSWERS: 'off', ORIVON_ETH_LIGHT_CLIENT: 'on', ORIVON_SECURE_DNS: 'on', ORIVON_TEST_INTEGRATION_VALUES: JSON.stringify({ [TEST_VALUE_NAME]: JSON.stringify({ clockOffsetMs: offset }) }) } })
    try {
      await waitFor(() => app.windows().length === 2)
      const chrome = findChrome(app)
      await waitForAddressBarStable(chrome)
      const shown = async (): Promise<boolean> => {
        const tab = await activeTabInfo(chrome)
        return (tab.address ?? '').startsWith(`ipfs://${NAME}`) && await app.evaluate(({ webContents }, name) => webContents.getAllWebContents().some((contents) => !contents.isDestroyed() && contents.getURL().includes(name) && !contents.isLoading() && /vitalik/i.test(contents.getTitle())), NAME)
      }
      // Opening the name starts the package's page, whose light client must then follow the chain. A first visit may end on the error page while it does, so the name is asked once more.
      await clickAddressBarRetrying(chrome, NAME)
      let opened = await waitFor(shown, SYNC_WITHIN_MS)
      if (!opened) {
        await clickAddressBarRetrying(chrome, NAME)
        opened = await waitFor(shown, OPEN_WITHIN_MS)
      }
      const page = opened ? '' : await app.evaluate(async ({ webContents }, name) => await (webContents.getAllWebContents().find((c) => !c.isDestroyed() && c.getURL().includes(name))?.executeJavaScript('document.body.innerText') ?? 'no page'), NAME)
      expect(opened, `${JSON.stringify(await activeTabInfo(chrome))}\n${String(page)}`).toBe(true)
      const report = await reportStatingTheClock(app)
      expect(report).toMatch(said)
      expect(report).toMatch(/Light client: synced/)
    } finally {
      await closeElectronApp(app, APP_CLOSE_RACE_MS)
    }
  }, SYNC_WITHIN_MS + OPEN_WITHIN_MS + 60_000)
})
