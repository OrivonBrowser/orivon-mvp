// Visual QA of a widget a Web3site offers, as the Dashboard type page draws it once the person added it: a group of its own
// under the dashboards, headed with the widget and what it is for, beside no radio. In light and in dark, audited, compared with
// a machine-local pixel baseline and written to qa-artifacts/latest/states/ for a reader (npm run qa:report lists them). The
// profile is seeded with the widget as the browser would keep it after the person pressed Add.
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.
import type { ElectronApplication } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { addWidget } from '../../src/integrations/registry-edit.js'
import { createIntegrationsService } from '../../src/main/integrations/integrations-service.js'
import { runPhase } from '../support/e2e-helpers.js'
import { ALL_BUILT_INS, SITE, namesUnder, openIntegrations, seedInstalled } from '../support/integrations-page-support.js'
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

async function state (check: Check, app: ElectronApplication, name: string, spec: StateSpec): Promise<void> {
  await prepareWindow(app)
  checkState(check, await captureState(app, name, spec))
}

/** The built-in dashboards, then one widget the site offers, added. */
function seed (dir: string): void {
  seedInstalled(dir, [], [], ALL_BUILT_INS)
  const service = createIntegrationsService({ userData: dir, privateSession: false, log: () => {} })
  const added = service.change((entries) => addWidget(entries, { origin: SITE, widget: { id: 'weather', name: 'Weather', entry: 'widgets/weather.html', minWidth: 120, minHeight: 80 }, installedAt: 2 }))
  expect(added.ok).toBe(true)
}

for (const scheme of SCHEMES) {
  it(`the Dashboard page draws an added widget under a heading of its own and offers it no radio (${scheme})`, async () => {
    const { app, chrome } = await launchShell({ scheme, seedProfile: seed })
    try {
      await runPhase('visual state of a widget on the Dashboard type page', async (check) => {
        const page = await openIntegrations(app, chrome, '/type/dashboard')
        check('the widget is drawn under its heading', await waitFor(async () => (await namesUnder(page, 'Widget on a new tab · Weather')).join() === 'Weather', 20_000))
        check('the dashboard choice lists only the two built-in dashboards', await page.locator('input[name="dashboard-choice"]').count() === 2)
        await page.mouse.move(1230, 420)
        await state(check, app, `integrations-widget-${scheme}`, {
          expected: 'orivon://integrations is open on the Dashboard type; the window, its tab strip and the address stay as they are. The page shows the heading of the type, and a boxed group titled "A new tab opens" with two rows, each a radio button and a name: "Quiet tab (built in)" with its radio filled and "Calm tab (built in)" with its radio empty. Below the group the type\'s rows: the two built-in dashboards, and a separate list under the heading "Widget on a new tab · Weather" holding one row named "Weather" with the site it comes from. The widget row has no radio button. Nothing overlaps or is cut at a side, the dim text is readable in this colour scheme, and no row is lit as if the pointer were on it.',
          action: 'Opened the Dashboard type of orivon://integrations on a profile with two built-in dashboards and one widget a site offers.'
        })
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)
}
