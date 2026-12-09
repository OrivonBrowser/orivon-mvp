// The package page, `orivon://integrations/GUI/<name>`, in the running shell: its own tab with no Settings sidebar, at the address a person sees. A package the build carries shows its module (the Pinning service for
// orivon.ipfs, under the package's own page with the node's settings; the Swarm storage for orivon.swarm), and one whose page already exists opens that page. An installed package with a page shows the page its site pinned, drawn by the browser in the sealed session of
// the site's host as a view over the page's body, kept at the place the body reports and gone when the tab goes elsewhere; an installed package without one says so, and its button goes back to Integrations. A name
// nothing holds, and a name that is not a package name, say that no package of that name is installed or listed.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/shell-pages/e2e-package-gui.test.ts
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication } from 'playwright'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, runPhase } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors, closeElectron, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { addSite, drawnBounds, drawnPage, NO_GUI_WORDS, NONE_LISTED_WORDS, ORIGIN_GUI, ORIGIN_PLAIN, openPackagePage, PACKAGE_NAMES, PAGE_HEADING, PAGE_URL, PKG_GUI, PKG_PLAIN, seedCatalogue, startPackageSites } from '../support/package-gui-support.js'
import { originOf } from '../../src/main/integrations/install-entry-points.js'
import { IPFS_GUI } from '../../src/packages/ipfs/gui/paths.js'
import { IPFS_PACKET } from '../../src/packages/ipfs/listing.js'
import { noNativeDialogs, stubNativeDialogs } from '../support/question-support.js'
import { findChrome, waitFor, waitForTab } from '../support/smoke-helpers.mjs'
import { launchPhase, ownedByPublisher } from '../web3/app-update-support.js'

const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 2 + DEFAULT_ACTION_TIMEOUT_MS * 24 + APP_CLOSE_RACE_MS * 2 + 300_000

const IPFS_GUI_URL = `${originOf(IPFS_PACKET)}/${IPFS_GUI}`

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

it('[app:package-page-draws-the-package-the-address-names] draws the package page for a built-in package, an installed one with a page and one without, and a name nothing holds', async () => {
  await runPhase('package-gui', async (check) => {
    const rig = await startPackageSites()
    let app: ElectronApplication | undefined
    try {
      app = await launchPhase(rig, { names: PACKAGE_NAMES, owners: ownedByPublisher(...Object.keys(PACKAGE_NAMES)), seed: seedCatalogue })
      const running = app
      await stubNativeDialogs(running)
      const chrome = findChrome(running)

      // A package the build carries: its module is drawn in a page of its own, its header naming the site it updates from as an added package's does.
      let page = await openPackagePage(running, chrome, 'orivon.ipfs')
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

      page = await openPackagePage(running, chrome, 'orivon.swarm')
      await page.waitForSelector('#row-swarm-storage-batches')
      check('orivon.swarm shows the Swarm storage section', (await page.locator('.gui-module-host h2').allTextContents()).join() === 'Swarm storage')
      check('the Swarm header draws the package\'s mark too', await waitFor(async () => await page.locator('.gui-head img.gui-mark.service-mark').count() === 1) && await page.locator('.gui-head .letter-tile').count() === 0)

      // A name nothing holds, and a name that is not one: the same words, and no card.
      for (const name of ['com.example.nothing', 'Not_A_Package']) {
        page = await openPackagePage(running, chrome, name)
        await page.waitForSelector('.gui-message')
        check(`${name}: the words are the unlisted ones, with no card`, (await page.locator('.gui-message').textContent()) === NONE_LISTED_WORDS && await page.locator('.gui-card').count() === 0)
        check(`${name}: the header says it is not installed`, (await page.locator('.gui-origin').textContent()) === 'Not installed')
      }

      // An installed package with a page: the browser draws it over the body, at the body's place, inside the tab's area.
      expect(await addSite(running, ORIGIN_GUI, 1)).toBe(true)
      expect(await addSite(running, ORIGIN_PLAIN, 2)).toBe(true)
      page = await openPackagePage(running, chrome, PKG_GUI)
      check('the header shows the site the package comes from', ((await page.locator('.gui-origin').textContent()) ?? '').includes('pkgguia.eth'))
      check('the header says nothing of a verified name for a name its site does not own', await page.locator('.gui-verified').count() === 0)
      check('the page has no Settings sidebar', await page.locator('.sidebar, .nav-item').count() === 0)
      expect(await waitFor(() => drawnPage(running, PAGE_URL) !== undefined, 60_000)).toBe(true)
      const drawn = drawnPage(running, PAGE_URL)
      check('the package\'s own page is drawn from its bundle', (await drawn?.locator('#package-page').textContent()) === PAGE_HEADING)
      const slot = await page.locator('#gui-slot').boundingBox()
      const bounds = await drawnBounds(running, PAGE_URL)
      check(`the page is drawn at the body's place (slot ${JSON.stringify(slot)}, view ${JSON.stringify(bounds)})`, slot !== null && bounds.drawn !== null && bounds.page !== null &&
        bounds.drawn.x - bounds.page.x === Math.round(slot.x) && bounds.drawn.y - bounds.page.y === Math.round(slot.y) && bounds.drawn.width === Math.round(slot.width) && bounds.drawn.height === Math.round(slot.height))
      check('the header is not covered: the page starts below it', slot !== null && slot.y >= (await page.locator('.gui-head').boundingBox())!.height - 1)

      // The tab goes to another package page: the view of the first is gone, and the second has none.
      await clickAddressBarRetrying(chrome, `orivon://integrations/GUI/${PKG_PLAIN}`)
      const moved = await waitForTab(chrome, { address: `orivon://integrations/GUI/${PKG_PLAIN}` })
      check(`the address bar follows the tab (${JSON.stringify(moved.info)})`, moved.ok)
      check('the view of the first package goes away when the tab navigates', await waitFor(async () => drawnPage(running, PAGE_URL) === undefined && (await drawnBounds(running, PAGE_URL)).drawn === null, 20_000))

      // An installed package without a page.
      page = await openPackagePage(running, chrome, PKG_PLAIN)
      await page.waitForSelector('.gui-state .btn')
      check('it says the package has no GUI', (await page.locator('.gui-message').textContent()) === NO_GUI_WORDS)
      check('the header shows the site that offers it', ((await page.locator('.gui-origin').textContent()) ?? '').includes('pkgguib.eth'))
      await page.getByRole('button', { name: 'Go back to Integrations' }).click()
      check('the button returns to the Integrations index', await waitFor(() => running.windows().some((window) => window.url() === 'orivon://settings/integrations'), 20_000))
      check('no native message box was opened', (await noNativeDialogs(running)).length === 0)
    } finally {
      if (app !== undefined) await closeElectron(app)
      await rig.close()
    }
  })
}, TEST_TIMEOUT_MS)
