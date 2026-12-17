// Visual QA of a copy that serves a group of orivon://settings/integrations and is switched off there: the row stays in the
// group, drawn as an off row, with the keyboard on its switch (a node of a profile is stored under BTC_NET_0_1 and listed under the
// read-only Bitcoin network it serves), in light and in dark, audited, compared with a machine-local pixel
// baseline and written to qa-artifacts/latest/states/ for a reader (npm run qa:report lists them).
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication } from 'playwright'
import type { Integration } from '../../src/contracts/index.js'
import { runPhase } from '../support/e2e-helpers.js'
import { ALL_BUILT_INS, CODE, MINE, describeBuiltIns, installedRow, namesUnder, openIntegrations, scrollSidebarTo, seedInstalled, servedNamesUnder } from '../support/integrations-page-support.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { captureState, checkState, prepareWindow, type Check, type StateSpec } from '../support/qa-visual.js'
import { waitFor } from '../support/smoke-helpers.mjs'

/** A node the person installed for the whole network: its row is stored under BTC_NET_0_1, so it is listed under the read-only network it also serves. */
const STORED = 'BTC_NET_0_1'
const NODE: Integration = { type: 'network-node', id: 'copy-node', name: 'Copy node', codes: [STORED] }

/** The group of the read-only Bitcoin network, which a node of BTC_NET_0_1 serves though its row is stored under that code, and the page that draws it. */
const SERVED = 'Bitcoin network \u00b7 BTC_NET_0_1_READONLY'
const SERVED_PATH = '/type/network-node?code=BTC_NET_0_1_READONLY'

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
    const { app, chrome } = await launchShell({ scheme, seedProfile: (dir: string) => { seedInstalled(dir, [installedRow(MINE, CODE), installedRow(NODE, STORED)]) } })
    try {
      await runPhase('visual state of a served copy switched off on the Integrations page', async (check) => {
        await describeBuiltIns(app, ALL_BUILT_INS)
        const page = await openIntegrations(app, chrome, SERVED_PATH)
        const group = page.locator('section.group', { has: page.locator('h3.group-head', { hasText: SERVED }) })
        const copy = group.locator('.irow.served-row', { has: page.locator('.row-name', { hasText: new RegExp(`^${NODE.name}$`) }) })
        const servedBefore = await servedNamesUnder(page, SERVED)
        check('the node stored under the whole network is listed under the read-only one, with the rows other packages of the build serve it with', servedBefore.includes(NODE.name), JSON.stringify(servedBefore))
        check('the copy reads on before the key is pressed', !(((await copy.locator('.row-health').textContent()) ?? '').startsWith('Off')))
        await copy.locator('.switch input').focus()
        await page.keyboard.press('Space')
        check('the copy reads Off in the group it serves', await waitFor(async () => ((await copy.locator('.row-health').textContent()) ?? '').startsWith('Off')))
        check('it is still among the copies the group lists, the same ones as before, and the group holds no row stored under its own key', JSON.stringify(await servedNamesUnder(page, SERVED)) === JSON.stringify(servedBefore) && (await namesUnder(page, SERVED)).length === 0)
        check('the keyboard is still on its switch', await copy.locator('.switch input').evaluate((each) => each === document.activeElement))
        check('the group does not read that nobody provides it', await group.locator('.empty-key').count() === 0)
        await scrollSidebarTo(page)
        await page.mouse.move(1230, 420)
        await state(check, app, `integrations-served-copy-off-${scheme}`, {
          expected: 'orivon://settings/integrations/type/network-node?code=BTC_NET_0_1_READONLY is open on "Nodes" under Settings, at the top of its page, which needs no scrolling to reach the keyboard: the window, its tab strip and the address stay as they are, and in the Settings sidebar (scrolled so that its line stands at the top) the one line "Integrations" (a network glyph) is highlighted with a small orange dot at its right end. Under the title, its count and the button "Add from a site...", a framed box labelled "PATH" reads a request for BTC_NET_0_1_READONLY: "Copy node" with the word "skipped" in a dashed chip, then "mempool.space (Bitcoin)" lit as the one that answers. At the left the framed list of codes shows the price nodes and the first network nodes, each with its code, its provider\'s name and a chevron; the line of the chosen code, "Bitcoin network", stands further down the list, below the window. At the right the framed panel of the Bitcoin network (read): under "Providers, in the order they are asked" stands ' + String(servedBefore.length) + ' card(s) of the rows that serve this code from another place, ' + servedBefore.map((name) => `"${name}"`).join(', ') + ', each with no grip or number; the card "' + NODE.name + '" is the one the keyboard is on, its switch OFF with a visible keyboard focus ring around it and a grey dot with "Off" under it; the card keeps its place in the list instead of leaving it, and the panel does not read that nobody provides the code. No card is lit as if the pointer were on it, and nothing overlaps.',
          action: `Opened orivon://settings/integrations on the read-only Bitcoin network, where the node "${NODE.name}" that the person installed for the whole Bitcoin network is listed as a row that serves the code, focused the switch of "${NODE.name}" and pressed Space.`
        })
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)
}
