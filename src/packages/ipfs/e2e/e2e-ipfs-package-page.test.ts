// The package page of the IPFS package, `orivon://integrations/GUI/orivon.ipfs`, in the running shell: its own tab with no Settings sidebar, at the address a person sees. The package is one the build
// carries, so its header names the site it updates from as an added package's does and draws the icon its packet ships; its module, the Pinning service, is drawn under the package's own page, which
// holds the node's settings.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/ipfs/e2e/e2e-ipfs-package-page.test.ts
import { afterAll, expect, it } from 'vitest'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, runPhase } from '../../../../test/support/e2e-helpers.js'
import { assertNoElectronSurvivors, closeElectron, DEFAULT_ACTION_TIMEOUT_MS } from '../../../../test/support/launch-electron.mjs'
import { drawnPage, openPackagePage } from '../../../../test/support/package-gui-support.js'
import { launchShell } from '../../../../test/support/qa-helpers.js'
import { waitFor, waitForTab } from '../../../../test/support/smoke-helpers.mjs'
import { originOf } from '../../../main/integrations/install-entry-points.js'
import { IPFS_GUI } from '../gui/paths.js'
import { IPFS_PACKET } from '../listing.js'

const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 2 + DEFAULT_ACTION_TIMEOUT_MS * 12 + APP_CLOSE_RACE_MS * 2 + 120_000

const IPFS_GUI_URL = `${originOf(IPFS_PACKET)}/${IPFS_GUI}`

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

it('[app:package-page-draws-the-package-the-address-names] draws the package page of the IPFS package: its header, the Pinning service under it and the node\'s settings as the package\'s own page', async () => {
  await runPhase('package-gui-ipfs', async (check) => {
    const { app: running, chrome } = await launchShell()
    try {
      // A package the build carries: its module is drawn in a page of its own, its header naming the site it updates from as an added package's does.
      const page = await openPackagePage(running, chrome, 'orivon.ipfs')
      const shown = await waitForTab(chrome, { address: 'orivon://integrations/GUI/orivon.ipfs' })
      check(`the address bar shows the address of the package page (${JSON.stringify(shown.info)})`, shown.ok)
      check('the page has no Settings sidebar', await page.locator('.sidebar, .nav-item').count() === 0)
      check(`the header names the site the package updates from, as an added package's does (${JSON.stringify(await page.locator('.gui-meta').textContent())})`, (await page.locator('.gui-origin').textContent()) === 'From ipfs.orivon.eth')
      check('the header names the package by its title and its name', (await page.locator('.gui-title').textContent()) === 'IPFS' && (await page.locator('.gui-name').textContent()) === 'orivon.ipfs')
      check('the header draws the package\'s mark, the icon its packet ships, and not a letter tile', await waitFor(async () => await page.locator('.gui-head img.gui-mark.service-mark').count() === 1) && await page.locator('.gui-head .letter-tile').count() === 0)
      await page.waitForSelector('#row-pinning-service .pinning-form')
      check('the Pinning service section is drawn under the package\'s own page', (await page.locator('.gui-module-host h2').allTextContents()).join() === 'Pinning service' && await page.locator('#gui-slot').count() === 1)
      expect(await waitFor(() => drawnPage(running, IPFS_GUI_URL) !== undefined, 60_000)).toBe(true)
      const node = drawnPage(running, IPFS_GUI_URL)
      check('the node\'s settings are the package\'s own page: the lookup service, the relay and keeping sites announced', (await node?.locator('.row-label').allTextContents())?.join() === 'Use a lookup service to find IPFS sites faster,Relay for publishing your sites,Keep published sites announced')
      check('Info and Integrations are the header\'s links', (await page.locator('.gui-links button').allTextContents()).join() === 'Info,Integrations')

    } finally {
      await closeElectron(running)
    }
  })
}, TEST_TIMEOUT_MS)
