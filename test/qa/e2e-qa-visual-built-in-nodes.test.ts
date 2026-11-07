// Visual QA of orivon://settings/integrations on its Network nodes list as the browser ships it, on a fresh profile with nothing seeded: the
// built-in THORChain node as one row under its own code, said to ship with the browser and to be working, in light and in dark,
// audited, compared with a machine-local pixel baseline and written to qa-artifacts/latest/states/ for a reader (npm run qa:report
// lists them).
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.

import type { ElectronApplication } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { runPhase } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { namesUnder, openIntegrations } from '../support/integrations-page-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { captureState, checkState, prepareWindow, type Check, type StateSpec } from '../support/qa-visual.js'
import { waitFor } from '../support/smoke-helpers.mjs'

const requested = (process.env['ORIVON_QA_SCHEMES'] ?? 'light,dark').split(',').map((s) => s.trim())
const SCHEMES = requested.filter((s): s is 'light' | 'dark' => s === 'light' || s === 'dark')
if (SCHEMES.length === 0 || SCHEMES.length !== requested.length) {
  throw new Error(`ORIVON_QA_SCHEMES must list "light" and/or "dark", comma-separated; got "${process.env['ORIVON_QA_SCHEMES'] ?? ''}"`)
}

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

const CODE = 'THORNODE_NET_0_1'
const NAME = 'THORNode (Nine Realms, Liquify)'

async function state (check: Check, app: ElectronApplication, name: string, spec: StateSpec): Promise<void> {
  await prepareWindow(app)
  checkState(check, await captureState(app, name, spec))
}

for (const scheme of SCHEMES) {
  it(`Integrations > Network nodes lists the built-in THORChain node under its code (${scheme})`, async () => {
    const { app, chrome } = await launchShell({ scheme })
    try {
      await runPhase('visual state of the built-in THORChain node on the Integrations page', async (check) => {
        const page = await openIntegrations(app, chrome)
        const group = page.locator('section.group', { has: page.locator('h3.group-head', { hasText: CODE }) })
        check('the THORChain node is the one row under its code', await waitFor(async () => (await namesUnder(page, CODE)).join() === NAME), (await namesUnder(page, CODE)).join())
        check('the row says it ships with the browser', (await group.locator('.row-origin').allTextContents()).join() === 'Built in', (await group.locator('.row-origin').allTextContents()).join())
        check('the row reads Working', await waitFor(async () => (await group.locator('.row-health').allTextContents()).join() === 'Working'), (await group.locator('.row-health').allTextContents()).join())
        // The browser ships other rows above this one, so the list is scrolled to the group the state is about.
        await group.locator('h3.group-head').evaluate((heading) => { heading.scrollIntoView({ block: 'start' }); document.querySelector('.content')?.scrollBy(0, -96) })
        await page.mouse.move(1230, 420)
        await state(check, app, `integrations-built-in-thornode-${scheme}`, {
          expected: 'orivon://settings/integrations is open on "Network nodes", scrolled down so that the heading "THORChain network · THORNODE_NET_0_1" sits in the upper half of the page, after the headings "Ethereum network · ETH_NET_0_1_READONLY", "Bitcoin network · BTC_NET_0_1" and "Ether price · ETH_PRICE_0_1"; the window, its tab strip and the address "orivon://settings/integrations/" stay as they are. A column of types stays in place at the left. Under the heading one boxed row: a grip of six dots, the number 1, the round turquoise mark of THORChain, the name "THORNode (Nine Realms, Liquify)" over a small grey line "Built in", a small grey "Web?" mark, the status "Working" with a green dot, a switch that is on and a round "more" button with three dots at the right end. Under it the heading "Boltz swaps · BOLTZ_NET_0_1" with its own built-in row, then the heading "EthFS · ETHFS_0_1" over one built-in row (an Ethereum mark, the name "EthFS" over "Built in" and a second small line "Uses ETH_NET_0_1: nothing answers it, ETH_0_1", grey but for the words "ETH_NET_0_1: nothing answers it", which are amber because this run keeps the light client off, with no "through your Ethereum node" beside either, a small grey "Web?" mark, the status "Needs setup: no Ethereum..." with an orange dot, cut short by an ellipsis, because this profile has no Ethereum node to read through, a switch that is on), then "Ethereum network · ETH_NET_0_1" with one boxed row for Helios (the row listed under "Ethereum network · ETH_NET_0_1_READONLY", drawn again here: an empty column where the grip and the number would be, the small dark square mark of Helios, a red-orange sun, the name "Helios" over a small grey line "Built in", a small grey "Web?" mark, the amber status "Needs setup: Turned off fo" cut short by an ellipsis since this run keeps the light client off, a switch that is on and a round "more" button), then "Bitcoin network · BTC_NET_0_1_READONLY" with one boxed row for "mempool.space (Bitcoin)", the row listed under "Bitcoin network · BTC_NET_0_1" above, drawn the same way with the mempool.space mark, a dark-to-blue square, and an empty column in place of the grip and the number, then "Bitcoin price · BTC_PRICE_0_1" over the top of one more row, "Chainlink prices" with the blue hexagon of Chainlink, cut off at the foot of the window. Every row wears the same small grey "Web?" mark before its status, and the status of the rows that need setup is cut short by an ellipsis. No dashed box reading "Nobody provides this yet" is drawn. No row is lit as if the pointer were on it, the rows share the same left and right edges, and nothing overlaps or is cut at a side.',
          action: 'Opened orivon://settings/integrations on a fresh profile and scrolled to the heading of the THORChain node (the page stops short of putting it at the top).'
        })
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)
}
