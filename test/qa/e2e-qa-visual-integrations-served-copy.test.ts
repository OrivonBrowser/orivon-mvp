// Visual QA of a copy that serves a group of orivon://settings/integrations and is switched off there: the row stays in the
// group, drawn as an off row, with the keyboard on its switch (the browser lists Chainlink prices under the Bitcoin price it
// serves, though it is stored under the Ether price), in light and in dark, audited, compared with a machine-local pixel
// baseline and written to qa-artifacts/latest/states/ for a reader (npm run qa:report lists them).
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication } from 'playwright'
import { runPhase } from '../support/e2e-helpers.js'
import { ALL_BUILT_INS, CODE, FEEDS, MINE, describeBuiltIns, installedRow, namesUnder, openIntegrations, scrollSidebarTo, seedInstalled, servedNamesUnder } from '../support/integrations-page-support.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { captureState, checkState, prepareWindow, type Check, type StateSpec } from '../support/qa-visual.js'
import { waitFor } from '../support/smoke-helpers.mjs'

const requested = (process.env['ORIVON_QA_SCHEMES'] ?? 'light,dark').split(',').map((s) => s.trim())
const SCHEMES = requested.filter((s): s is 'light' | 'dark' => s === 'light' || s === 'dark')
if (SCHEMES.length === 0 || SCHEMES.length !== requested.length) {
  throw new Error(`ORIVON_QA_SCHEMES must list "light" and/or "dark", comma-separated; got "${process.env['ORIVON_QA_SCHEMES'] ?? ''}"`)
}

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

async function state (check: Check, app: ElectronApplication, name: string, spec: StateSpec): Promise<void> {
  await prepareWindow(app)
  checkState(check, await captureState(app, name, spec))
}

for (const scheme of SCHEMES) {
  it(`orivon://settings/integrations keeps a served copy switched off in its group, drawn as off, with the keyboard on its switch (${scheme})`, async () => {
    const { app, chrome } = await launchShell({ scheme, seedProfile: (dir: string) => { seedInstalled(dir, [installedRow(MINE, CODE)]) } })
    try {
      await runPhase('visual state of a served copy switched off on the Integrations page', async (check) => {
        await describeBuiltIns(app, ALL_BUILT_INS)
        const page = await openIntegrations(app, chrome, '/type/network-node')
        const copy = page.locator('section.group', { has: page.locator('h3.group-head', { hasText: FEEDS }) }).locator('.irow.served-row')
        await copy.locator('.switch input').focus()
        await page.keyboard.press('Space')
        check('the copy reads Off in the group it serves', await waitFor(async () => ((await copy.locator('.row-health').textContent()) ?? '').startsWith('Off')))
        check('it is still the one copy the group lists, after the four rows the person places', (await servedNamesUnder(page, FEEDS)).join() === 'Chainlink prices' && (await namesUnder(page, FEEDS)).join() === 'Alpha feed,Beta feed,Gamma feed,My feed')
        check('the keyboard is still on its switch', await copy.locator('.switch input').evaluate((each) => each === document.activeElement))
        check('the group does not read that nobody provides it', await page.locator('section.group', { has: page.locator('h3.group-head', { hasText: FEEDS }) }).locator('.empty-key').count() === 0)
        await page.locator('h3.group-head', { hasText: FEEDS }).evaluate((heading) => { heading.scrollIntoView({ block: 'start' }); document.querySelector('.content')?.scrollBy(0, -96) })
        await scrollSidebarTo(page)
        await page.mouse.move(1230, 420)
        await state(check, app, `integrations-served-copy-off-${scheme}`, {
          expected: 'orivon://settings/integrations is open on "Nodes", scrolled down so that its line and the small grey heading "Price nodes" stand at the top of the pane (the way back with its link "Integrations" and the title "Nodes" with its line are scrolled out of view above them); the window, its tab strip and the address "orivon://settings/integrations/type/network-node" stay as they are. In the Settings sidebar the one line "Integrations" (a network glyph) is highlighted with a small orange dot at its right end, and no line is nested under it. Directly under "Price nodes" the heading "Bitcoin price · BTC_PRICE_0_1" holds five rows one under another. Each of the first four ("Alpha feed", "Beta feed", "Gamma feed", "My feed") has a grip of six dots at its left, the number 1 to 4, a round coloured letter tile, its name over a small grey line ("Built in" for the first three, "site.example" for the last), "Working" with a green dot, an on and filled switch and a round "more" button with three dots at the right end. The fifth row is "Chainlink prices", the browser\'s node that is stored under the Ether price and listed here because it serves this code; its switch was pressed from the keyboard, so the row has not left the group: it is drawn as an off row, its name, its blue hexagon, "Built in" and the line "Uses ETH_NET_0_1_READONLY: nothing answers it" dimmer than the rows above, the status "Off" with a grey dot, a switch that is off (a grey knob at the left of an unfilled track) with a focus ring around it, the "more" button like the others, and an empty column where the grip and the number would be. No line reads "Nobody provides this yet" and no link stands under the five rows. Below comes the heading "Ether price · ETH_PRICE_0_1" over the same Chainlink prices row, stored there and drawn the same way and off (a grip and the number 1 at its left, its name, its blue hexagon, "Built in" and the "Uses" line dimmer than the rows above, the status "Off" with a grey dot and a switch that is off, with no focus ring), a small link "Back to built-in" under it at the left, then the small grey heading "Network nodes" with "IPFS · IPFS_0_1" directly under it, over one built-in row with the teal cube of the IPFS node and "Working", cut off at the foot of the window. No row is lit as if the pointer were on it, rows share the same left and right edges, nothing overlaps and nothing is cut. Over each list of rows stands a slim framed box labelled "PATH" that reads what happens to a request, chips joined by arrows, and each row is a raised card with its grey "Web?" mark right after the name.',
          action: 'Described three built-ins for one code, started with an installed integration for it, opened orivon://settings/integrations, focused the switch of "Chainlink prices" in the Bitcoin price group, where the browser lists it as a row that serves the code, and pressed Space.'
        })
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)
}
