// Visual QA of a widget a Web3site offers, as the Dashboard type page draws it once the person added it: a list of its own
// under the dashboards, headed with the widget and what it is for, with no radio in the choice of what a new tab opens. In light and in dark, audited, compared with
// a machine-local pixel baseline and written to qa-artifacts/latest/states/ for a reader (npm run qa:report lists them). The
// profile is seeded with the widget as the browser would keep it after the person pressed Add.
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.
import type { ElectronApplication } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import type { Integration } from '../../src/contracts/index.js'
import { addWidget } from '../../src/integrations/registry-edit.js'
import { createIntegrationsService } from '../../src/main/integrations/integrations-service.js'
import { runPhase } from '../support/e2e-helpers.js'
import { ALL_BUILT_INS, SITE, installedRow, namesUnder, openIntegrations, seedInstalled } from '../support/integrations-page-support.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { withoutPackets } from '../support/preinstalled-packets.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { captureState, checkState, prepareWindow, type Check, type StateSpec } from '../support/qa-visual.js'
import { waitFor } from '../support/smoke-helpers.mjs'

const requested = (process.env['ORIVON_QA_SCHEMES'] ?? 'light,dark').split(',').map((s) => s.trim())
const SCHEMES = requested.filter((s): s is 'light' | 'dark' => s === 'light' || s === 'dark')
if (SCHEMES.length === 0 || SCHEMES.length !== requested.length) {
  throw new Error(`ORIVON_QA_SCHEMES must list "light" and/or "dark", comma-separated; got "${process.env['ORIVON_QA_SCHEMES'] ?? ''}"`)
}

/** The listing of a launch the build's packets are left out of: the dashboards a packet adds (the ENS record page) would stand in the choice of a new tab and in the list, and the page this spec draws holds the two it seeds. */
const noPackets = withoutPackets()

afterAll(async () => {
  noPackets.dispose()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

async function state (check: Check, app: ElectronApplication, name: string, spec: StateSpec): Promise<void> {
  await prepareWindow(app)
  checkState(check, await captureState(app, name, spec))
}

const HOME: Integration = { type: 'dashboard', id: 'home', name: 'Harbour board', entry: 'home.html' }

/** One installed dashboard, so the choice of a new tab is drawn, then one widget the site offers, added. */
function seed (dir: string): void {
  seedInstalled(dir, [installedRow(HOME, 'dashboard')], [], ALL_BUILT_INS)
  const service = createIntegrationsService({ userData: dir, privateSession: false, log: () => {} })
  const added = service.change((entries) => addWidget(entries, { origin: SITE, widget: { id: 'weather', name: 'Weather', entry: 'widgets/weather.html', minWidth: 120, minHeight: 80 }, installedAt: 2 }))
  expect(added.ok).toBe(true)
}

for (const scheme of SCHEMES) {
  it(`the Dashboard page draws an added widget under a heading of its own and offers it no radio (${scheme})`, async () => {
    const { app, chrome } = await launchShell({ scheme, seedProfile: seed, env: noPackets.env })
    try {
      await runPhase('visual state of a widget on the Dashboard type page', async (check) => {
        const page = await openIntegrations(app, chrome, '/type/dashboard')
        check('the widget is drawn under its heading', await waitFor(async () => (await namesUnder(page, 'Widget on a new tab · Weather')).join() === 'Weather', 20_000))
        check('the choice of a new tab lists the two dashboards and not the widget', await page.locator('input[name="dashboard-choice"]').count() === 2)
        await page.mouse.move(1230, 420)
        await state(check, app, `integrations-widget-${scheme}`, {
          expected: 'orivon://settings/integrations is open on the Dashboard type; the window, its tab strip and the address stay as they are. In the Settings sidebar the one line "Integrations" is highlighted with a small orange dot at its right end and no line is nested under it. The pane shows a small link "Integrations" with a chevron pointing left before it over the heading "Dashboard" and its one-sentence blurb, and under the blurb a boxed group titled "A new tab opens" with two rows, each a radio button and a name: "Orivon new tab (built in)" with its radio filled, and "Harbour board (site.example)" with its radio empty. Below the group the usual boxed list of the two dashboards, and under it a separate boxed list headed "Widget on a new tab \u00b7 Weather" holding one row, "Weather" with the site under it, a green dot and "Working", and a switch turned on at the right end. The widget row has no radio button and no "Make default" button. Nothing overlaps or is cut at a side, the dim text is readable in this colour scheme, and no row is lit as if the pointer were on it.',
          action: 'Opened the Dashboard type of orivon://settings/integrations on a profile with the built-in new tab, one installed dashboard and one widget a site offers.'
        })
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)
}
