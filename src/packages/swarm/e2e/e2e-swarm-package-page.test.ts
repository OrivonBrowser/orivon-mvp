// The package page of the Swarm package, `orivon://integrations/GUI/orivon.swarm`, in the running shell: the package is one the build carries, so its page shows its module, the Swarm storage section,
// and its header draws the icon its packet ships.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/swarm/e2e/e2e-swarm-package-page.test.ts
import { afterAll, expect, it } from 'vitest'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, runPhase } from '../../../../test/support/e2e-helpers.js'
import { assertNoElectronSurvivors, closeElectron, DEFAULT_ACTION_TIMEOUT_MS } from '../../../../test/support/launch-electron.mjs'
import { openPackagePage } from '../../../../test/support/package-gui-support.js'
import { launchShell } from '../../../../test/support/qa-helpers.js'
import { waitFor } from '../../../../test/support/smoke-helpers.mjs'

const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 2 + DEFAULT_ACTION_TIMEOUT_MS * 8 + APP_CLOSE_RACE_MS * 2 + 120_000

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

it('[app:package-page-draws-the-package-the-address-names] shows the Swarm storage section on the package page of the Swarm package and draws the package\'s mark in its header', async () => {
  await runPhase('package-gui-swarm', async (check) => {
    const { app: running, chrome } = await launchShell()
    try {
      const page = await openPackagePage(running, chrome, 'orivon.swarm')
      await page.waitForSelector('#row-swarm-storage-batches')
      check('orivon.swarm shows the Swarm storage section', (await page.locator('.gui-module-host h2').allTextContents()).join() === 'Swarm storage')
      check('the Swarm header draws the package\'s mark too', await waitFor(async () => await page.locator('.gui-head img.gui-mark.service-mark').count() === 1) && await page.locator('.gui-head .letter-tile').count() === 0)

    } finally {
      await closeElectron(running)
    }
  })
}, TEST_TIMEOUT_MS)
