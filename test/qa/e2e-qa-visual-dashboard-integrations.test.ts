// Visual QA of choosing the dashboard a new tab opens: the Dashboard type page with the radios that say which is in use and the
// Use button, and the banner on Orivon's new tab when the dashboard the person chose could not be shown, with Try again and Change.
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
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { captureState, checkState, prepareWindow, type Check, type StateSpec } from '../support/qa-visual.js'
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
          expected: 'orivon://integrations is open on the Dashboard type; the window, its tab strip and the address stay as they are. At the left the column of types with "Dashboard" lit and the count 2. The pane shows the heading "Dashboard" and its one-sentence blurb, and under the blurb a boxed group titled "A new tab opens" with two rows, each a radio button and a name: "Orivon new tab (built in)" with its radio filled, and "Harbour board (site.example)" with its radio empty. At the right end of the group a small button "Use" drawn dim, as it is off. Below the group the usual boxed list of two rows: "Harbour board" with the site under it, "Not the one in use" and a button "Make default"; and "Orivon new tab" with "Built in" under it, a green dot and "Working", and a green "Default" chip. Nothing overlaps or is cut at a side, the dim text is readable in this colour scheme, and no row is lit as if the pointer were on it.',
          action: 'Opened the Dashboard type of orivon://integrations on a profile with the built-in new tab and one installed dashboard.'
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
        // Two new-tab pages share one address and the window capture pairs a page with a view by address, so it would shoot the page of the tab behind. Leave the new tab alone.
        const inFront = async (): Promise<Page | undefined> => {
          for (const window of app.windows()) if (window.url().includes('/newtab/') && await window.evaluate(() => document.visibilityState === 'visible').catch(() => false)) return window
          return undefined
        }
        const kept = await inFront()
        check('the new tab is in front', kept !== undefined)
        await runCommand(chrome, 'tab.previous')
        check('the first tab is in front', kept !== undefined && await waitFor(async () => await kept.evaluate(() => document.visibilityState === 'hidden').catch(() => false), 10_000))
        await runCommand(chrome, 'tab.close')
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
}
