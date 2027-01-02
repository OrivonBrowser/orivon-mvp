// Visual QA of choosing the dashboard a new tab opens: the Dashboard type page with the radios that say which is in use and the
// Use button, the banner on Orivon's new tab when the dashboard the person chose could not be shown, with Try again and Change,
// and the Widgets screen of Orivon's own new tab with two widgets added, with and without the menu of one open.
// Each in light and in dark, audited, compared with a machine-local pixel baseline and written to qa-artifacts/latest/states/
// for a reader (npm run qa:report lists them). The profile is seeded with the installed dashboard, and for the banner with a
// record of files that are not on disk, which is the way a chosen dashboard fails to load.
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import type { Integration } from '../../src/contracts/index.js'
import { replaceActive } from '../../src/integrations/registry-edit.js'
import { createIntegrationsService } from '../../src/main/integrations/integrations-service.js'
import { runCommand } from '../support/auth-support.js'
import { runPhase } from '../support/e2e-helpers.js'
import { ALL_BUILT_INS, SITE, installedRow, openIntegrations, seedGrant, seedInstalled } from '../support/integrations-page-support.js'
import { registerBareSite, startAppServer } from '../integrations/use-support.js'
import { CLOCK, WEATHER, addWidget, inContents, stackOf, widgetSiteRoutes } from '../integrations/widget-support.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { captureState, checkState, prepareWindow, type Check, type Rect, type StateSpec } from '../support/qa-visual.js'
import { waitFor } from '../support/smoke-helpers.mjs'

const requested = (process.env['ORIVON_QA_SCHEMES'] ?? 'light,dark').split(',').map((s) => s.trim())
const SCHEMES = requested.filter((s): s is 'light' | 'dark' => s === 'light' || s === 'dark')
if (SCHEMES.length === 0 || SCHEMES.length !== requested.length) {
  throw new Error(`ORIVON_QA_SCHEMES must list "light" and/or "dark", comma-separated; got "${process.env['ORIVON_QA_SCHEMES'] ?? ''}"`)
}

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const HOME: Integration = { type: 'dashboard', id: 'home', name: 'Harbour board', entry: 'home.html' }
const KEY = 'dashboard'

async function state (check: Check, app: ElectronApplication, name: string, spec: StateSpec): Promise<void> {
  await prepareWindow(app)
  checkState(check, await captureState(app, name, spec))
}

/** The dashboard installed, and when `chosen` is set the one in use, with a record that names files that are not on disk. */
function seed (dir: string, chosen: boolean): void {
  seedInstalled(dir, [installedRow(HOME, KEY)], [], ALL_BUILT_INS)
  if (!chosen) return
  seedGrant(dir, HOME, { bundleHash: 'ab'.repeat(32) })
  const service = createIntegrationsService({ userData: dir, privateSession: false, log: () => {} })
  expect(service.change((entries) => replaceActive(entries, { id: `${SITE}#${HOME.id}`, key: KEY })).ok).toBe(true)
}

for (const scheme of SCHEMES) {
  it(`the Dashboard page offers Orivon's new tab and the installed dashboard with a radio each and Use (${scheme})`, async () => {
    const { app, chrome } = await launchShell({ scheme, seedProfile: (dir: string) => { seed(dir, false) } })
    try {
      await runPhase('visual state of the Dashboard type page', async (check) => {
        const page = await openIntegrations(app, chrome, '/type/dashboard')
        check('the choices are drawn', await waitFor(async () => await page.locator('input[name="dashboard-choice"]').count() === 2, 20_000))
        check('Use is off while the choice in use is the one picked', await page.locator('[data-focus="dashboard:use"]').isDisabled())
        await page.mouse.move(1230, 420)
        await state(check, app, `integrations-dashboard-choice-${scheme}`, {
          expected: 'orivon://settings/integrations is open on the Dashboard type; the window, its tab strip and the address stay as they are. In the Settings sidebar the one line "Integrations" is highlighted with a small orange dot at its right end and no line is nested under it. The pane shows a small link "Integrations" with a chevron pointing left before it over the heading "Dashboard" and its one-sentence blurb, and under the blurb a boxed group titled "A new tab opens" with two rows, each a radio button and a name: "Orivon new tab (built in)" with its radio filled, and "Harbour board (site.example)" with its radio empty. At the right end of the group a small button "Use" drawn dim, as it is off. Below the group the usual boxed list of two rows: "Harbour board" with the site under it, "Not the one in use" and a button "Make default"; and "Orivon new tab" with "Built in" under it, a green dot and "Working", and a green "Default" chip. Nothing overlaps or is cut at a side, the dim text is readable in this colour scheme, and no row is lit as if the pointer were on it.',
          action: 'Opened the Dashboard type of orivon://settings/integrations on a profile with the built-in new tab and one installed dashboard.'
        })
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)

  it(`a new tab says why the chosen dashboard is not shown and offers Try again and Change (${scheme})`, async () => {
    const { app, chrome } = await launchShell({ scheme, seedProfile: (dir: string) => { seed(dir, true) } })
    try {
      await runPhase('visual state of the new tab banner', async (check) => {
        await runCommand(chrome, 'tab.new')
        // The page of the tab in front: a page of a tab behind has the banner too, and is not painted.
        const banner = (): Promise<boolean> => Promise.all(app.windows().map(async (window) => window.url().includes('/newtab/') && await window.evaluate(() => document.visibilityState === 'visible' && document.getElementById('dashboard-notice')?.hidden === false).catch(() => false))).then((each) => each.includes(true))
        check('the banner is shown', await waitFor(banner, 30_000))
        // Two new-tab pages share one address and the window capture pairs a page with a view by address, so it would shoot the page of the tab behind. The first tab is closed, and the capture holds the page of the one left.
        const tabs = chrome.getByRole('tab')
        await runCommand(chrome, 'tab.previous')
        check('the first tab is in front', await waitFor(async () => await tabs.first().getAttribute('aria-selected') === 'true', 10_000))
        await runCommand(chrome, 'tab.close')
        check('one tab is left', await waitFor(async () => await tabs.count() === 1, 10_000))
        check('the banner is shown on the tab that is left', await waitFor(banner, 30_000))
        await state(check, app, `integrations-dashboard-banner-${scheme}`, {
          expected: 'Orivon\'s own new tab in the window: the search box and the featured apps as on any start. Above them a banner in the page\'s own surface colour across the content width with the words "Your dashboard (site.example) could not load. Showing Orivon\'s new tab." at the left and two small buttons at the right, "Try again" and "Change". The banner is not red or yellow, does not cover the search box, and its words are not cut. Nothing overlaps or is cut at a side, the dim text is readable in this colour scheme, and nothing is lit as if the pointer were on it.',
          action: 'Started with a chosen dashboard whose files are not on disk and opened a new tab.'
        })
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)

  it(`Orivon's new tab draws the Widgets screen with two added widgets laid over their cells, and the menu of one (${scheme})`, async () => {
    const site = await startAppServer(widgetSiteRoutes())
    const { app, chrome } = await launchShell({ scheme })
    try {
      // A row of a loopback site is never written to the profile, so the widgets are added to the running browser, as the person's Add would.
      await registerBareSite(app, site.origin, 'app.orivon.widgets.site')
      expect(await addWidget(app, site.origin, WEATHER)).toBe(true)
      expect(await addWidget(app, site.origin, CLOCK)).toBe(true)
      await runPhase('visual state of the Widgets screen of the new tab', async (check) => {
        const prefix = `${site.origin}/widgets/`
        const shown = (): Promise<Page | undefined> => Promise.all(app.windows().map(async (window) => window.url().includes('/newtab/') && await window.evaluate(() => document.visibilityState === 'visible' && document.documentElement.dataset['settled'] === '1' && document.querySelectorAll('#widgets-grid .widget').length === 2).catch(() => false) ? window : undefined)).then((each) => each.find((window) => window !== undefined))
        let page: Page | undefined
        check('the new tab draws both widgets', await waitFor(async () => { page = await shown(); return page !== undefined }, 30_000))
        const tabAt = await (page as Page).evaluate(() => location.href)
        await (page as Page).locator('.screen-name[data-name="Widgets"]').click()
        check('the Widgets screen is in front', await waitFor(async () => await (page as Page).locator('#widgets-section').evaluate((section) => Math.abs(section.getBoundingClientRect().left) < 1), 10_000))
        check('both widget pages are over the tab and ran', await waitFor(async () => (await stackOf(app, tabAt, prefix)).widgets.length === 2 && await inContents(app, prefix, 'document.body.dataset.orivon') === 'object', 30_000))
        const tab = (await stackOf(app, tabAt, prefix)).tab as Rect
        // The address of the loopback site names a port that differs on every run: its text is not compared.
        const origins = await (page as Page).evaluate(() => [...document.querySelectorAll('.widget-origin')].map((each) => { const r = each.getBoundingClientRect(); return { x: r.left, y: r.top, width: r.width, height: r.height } }))
        const ignore = origins.map((each) => ({ x: Math.floor(tab.x + each.x) - 1, y: Math.floor(tab.y + each.y) - 1, width: Math.ceil(each.width) + 2, height: Math.ceil(each.height) + 2 }))
        // A virtual display leaves its own pointer over the middle of the page, which lights the tile under it: park the page's pointer where nothing is drawn.
        await (page as Page).mouse.move(1230, 420)
        await state(check, app, `newtab-widgets-${scheme}`, {
          expected: 'Orivon\'s own new tab on its Widgets screen: the wallpaper, and in the middle of the room above the dock two boxed cells side by side in the page\'s own surface colour with rounded corners. Each cell has a one-line header: the widget name at the left in bold ("Weather" in the left cell, "Clock" in the right), the address of its site beside it in dimmer text, and at the right end a small button with three dots. Under each header the widget\'s own page fills the rest of the cell inside a small margin: a light blue-grey page with the widget name as a large heading ("Weather", "Clock"). The widget pages do not cover the headers, are cut at no side and stay inside their cells. No search box is on this screen. Above the dock the words "Widgets", "Home" and "All apps" with "Widgets" the bright one, and at the right edge of the page a small arrow. The dock at the bottom holds app icons with names and, after a thin line, "All apps". The "Report a bug" pill is in the bottom left corner, clear of the dock. Nothing is lit as if the pointer were on it and the dim text is readable in this colour scheme.',
          action: 'Added two widgets of a loopback site to the running browser and waited for both widget pages to run over the new tab.',
          ignore
        })
        await (page as Page).locator('#widgets-grid .widget').first().locator('.widget-menu-button').click()
        await (page as Page).locator('#widgets-grid .widget').first().locator('.widget-menu:not([hidden])').waitFor()
        await state(check, app, `newtab-widgets-menu-${scheme}`, {
          expected: 'The same new tab with the menu of the first widget open: the header of the "Weather" cell is covered, in the cell\'s own surface colour, by a row of three plain text buttons at its right, "Move up" dimmed because the cell is first, then "Move down" and "Remove", with the three-dots button at the far right. The menu stays inside the header: the widget page under it is not covered and the second cell is unchanged. Nothing overlaps or is cut and the text is readable in this colour scheme.',
          action: 'Pressed the three-dots button of the first widget.',
          ignore
        })
      })
    } finally {
      await closeElectron(app)
      await site.close()
    }
  }, QA_TEST_TIMEOUT_MS)
}
