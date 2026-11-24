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
import { ALL_BUILT_INS, CODE, FEEDS, FEEDS_PATH, MINE, describeBuiltIns, installedRow, namesUnder, openIntegrations, scrollSidebarTo, seedInstalled, servedNamesUnder } from '../support/integrations-page-support.js'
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
        const page = await openIntegrations(app, chrome, FEEDS_PATH)
        const copy = page.locator('section.group', { has: page.locator('h3.group-head', { hasText: FEEDS }) }).locator('.irow.served-row')
        await copy.locator('.switch input').focus()
        await page.keyboard.press('Space')
        check('the copy reads Off in the group it serves', await waitFor(async () => ((await copy.locator('.row-health').textContent()) ?? '').startsWith('Off')))
        check('it is still the one copy the group lists, after the four rows the person places', (await servedNamesUnder(page, FEEDS)).join() === 'Chainlink prices' && (await namesUnder(page, FEEDS)).join() === 'Alpha feed,Beta feed,Gamma feed,My feed')
        check('the keyboard is still on its switch', await copy.locator('.switch input').evaluate((each) => each === document.activeElement))
        check('the group does not read that nobody provides it', await page.locator('section.group', { has: page.locator('h3.group-head', { hasText: FEEDS }) }).locator('.empty-key').count() === 0)
        await scrollSidebarTo(page)
        await page.mouse.move(1230, 420)
        await state(check, app, `integrations-served-copy-off-${scheme}`, {
          expected: 'orivon://settings/integrations/type/network-node?code=BTC_PRICE_0_1 is open on "Nodes" under Settings and scrolled down, because the keyboard went to a switch low in the panel: the window, its tab strip and the address stay as they are, and in the Settings sidebar the one line "Integrations" (a network glyph) is highlighted with a small orange dot at its right end. At the left the framed list of codes shows its middle part: lines for "IPFS", "Swarm", "EthFS", a second "IPFS" and "Swarm" (IPFS_0_2, SWARM_0_2), then the small grey heading "Chain nodes" and the lines "Ethereum network" and "Gnosis network" (each reads "Switched off", because this run keeps the light client off), "Bitcoin network" and "THORChain network", each with its mark, its code, its provider\'s name and a chevron. At the right the lower part of the panel of "BITCOIN PRICE": the end of the first card (a green dot with "Working") and the cards "Beta feed" 2, "Gamma feed" 3 and "My feed" 4, each on, with a grip, its number, a tile with its letter, its name with a "Web?" mark, a switch and three dots and "Working" on a line of its own. The fifth card is "Chainlink prices", the browser\'s row that serves the code from another place: no grip or number, the blue Chainlink hexagon, "Built in" and "Uses ETH_NET_0_1_READONLY: nothing answers it" in amber on two lines, its switch OFF with a visible keyboard focus ring around it and a grey dot with "Off" under it; the card keeps its place in the list instead of leaving it. Under the cards the line "The first provider that is on answers. Drag one by its grip, or press Alt and an arrow key on it, to put it higher or lower. One that is off is skipped." and the panel\'s lower edge with its small accent corner. No card is lit as if the pointer were on it, and nothing overlaps.',
          action: 'Described three built-ins for one code, started with an installed integration for it, opened orivon://settings/integrations, focused the switch of "Chainlink prices" in the Bitcoin price group, where the browser lists it as a row that serves the code, and pressed Space.'
        })
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)
}
