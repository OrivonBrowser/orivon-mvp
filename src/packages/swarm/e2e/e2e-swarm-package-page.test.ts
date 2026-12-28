// The package page of the Swarm package, `orivon://integrations/GUI/orivon.swarm`, in the running shell: its header draws the icon its packet ships, and the package's own page, drawn by the node's declaration, holds
// the Swarm storage and the node of the person's own.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/swarm/e2e/e2e-swarm-package-page.test.ts
import { afterAll, expect, it } from 'vitest'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, runPhase } from '../../../../test/support/e2e-helpers.js'
import { assertNoElectronSurvivors, closeElectron, DEFAULT_ACTION_TIMEOUT_MS } from '../../../../test/support/launch-electron.mjs'
import { launchShell } from '../../../../test/support/qa-helpers.js'
import { waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { openSwarmPage } from './swarm-node-page.test-helpers.js'

const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 2 + DEFAULT_ACTION_TIMEOUT_MS * 8 + APP_CLOSE_RACE_MS * 2 + 120_000

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

it('[app:package-page-draws-the-package-the-address-names] shows the Swarm storage section on the package page of the Swarm package and draws the package\'s mark in its header', async () => {
  await runPhase('package-gui-swarm', async (check) => {
    const { app: running, chrome } = await launchShell()
    try {
      const drawn = await openSwarmPage(running, chrome)
      await drawn.waitForSelector('#row-swarm-storage-batches')
      check('orivon.swarm shows the Swarm storage section', (await drawn.locator('h1, h2').allTextContents()).join() === 'Swarm storage')
      check('the section holds the storage, the uploads (hidden until there is one), the node of one\'s own and the limit, as the package\'s own page', (await drawn.locator('.row-label').allTextContents()).join() === 'Your storage,Publishing to Swarm,Publish through a node of your own,How much can be uploaded')
      const asleep = async (): Promise<boolean> => /^The Swarm node is not running\. It starts when a Swarm address or a publish needs it\.$/.test((await drawn.locator('#storage-node').textContent()) ?? '')
      check('the node page answered: the node\'s state is told in words, not left checking', await waitFor(asleep, 60_000))
      // The page has read the node's batches by now, and reads them again at the button: a node that is not running is not started for it.
      await drawn.locator('#storage-refresh').click()
      await drawn.waitForTimeout(2_000)
      check('reading the batches of a node that is not running starts none: it still says it starts when an address or a publish needs it', await asleep())
      const page = running.windows().find((window) => !window.isClosed() && window.url().startsWith('orivon://integrations/GUI/'))
      check('the Swarm header draws the package\'s mark too', page !== undefined && await waitFor(async () => await page.locator('.gui-head img.gui-mark.service-mark').count() === 1) && await page.locator('.gui-head .letter-tile').count() === 0)
      check('the package page holds the slot its own page is laid over, and draws no module of the browser\'s', page !== undefined && await page.locator('#gui-slot').count() === 1 && await page.locator('.gui-module-host').count() === 0)
    } finally {
      await closeElectron(running)
    }
  })
}, TEST_TIMEOUT_MS)
