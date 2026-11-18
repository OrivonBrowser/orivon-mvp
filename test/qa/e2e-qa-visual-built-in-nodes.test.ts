// Visual QA of orivon://settings/integrations on its Nodes list as the browser ships it, on a fresh profile with nothing seeded: the
// built-in THORChain node as the one provider of its own code, said to ship with the browser and to be working, in light and in dark,
// audited, compared with a machine-local pixel baseline and written to qa-artifacts/latest/states/ for a reader (npm run qa:report
// lists them).
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.

import type { ElectronApplication, Locator, Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { runPhase } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { chooseCode, namesUnder, openIntegrations } from '../support/integrations-page-support.js'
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

const NARROW = { width: 700, height: 800 }
const HALF = { width: 960, height: 800 }

async function state (check: Check, app: ElectronApplication, name: string, spec: StateSpec, size?: { width: number, height: number }): Promise<void> {
  await prepareWindow(app, size)
  checkState(check, await captureState(app, name, spec))
}

/** Whether the list of codes and the chosen code's panel share a row of the page: the two columns of the wide layout, as against one above the other. */
async function sideBySide (page: Page): Promise<boolean> {
  return await page.evaluate(() => {
    const list = document.querySelector('.code-list')?.getBoundingClientRect()
    const panel = document.querySelector('.code-detail')?.getBoundingClientRect()
    return list !== undefined && panel !== undefined && list.right <= panel.left && list.top < panel.bottom && panel.top < list.bottom
  })
}

/** Where a row of the page hides its words or loses its place: the status words and the Uses lines are read whole, and a switch and a menu stay inside their row. */
async function hiddenOrOutside (body: Locator): Promise<string[]> {
  return await body.evaluate((root) => {
    const found: string[] = []
    for (const row of root.querySelectorAll<HTMLElement>('.irow')) {
      const box = row.getBoundingClientRect()
      for (const cell of row.querySelectorAll<HTMLElement>('.row-health > span:not(.dot), .row-uses, .row-uses-warn')) {
        if (getComputedStyle(cell).textOverflow === 'ellipsis' || cell.scrollWidth > cell.clientWidth) found.push(`cut: ${cell.textContent ?? ''}`)
      }
      const name = row.querySelector<HTMLElement>('.row-main')
      if (name !== null && name.getBoundingClientRect().width < 120) found.push(`name column collapsed: ${name.textContent ?? ''}`)
      for (const control of row.querySelectorAll<HTMLElement>('.row-control, .btn.icon')) {
        const at = control.getBoundingClientRect()
        if (at.left < box.left || at.right > box.right || at.top < box.top || at.bottom > box.bottom) found.push(`outside its row: ${control.className}`)
      }
    }
    return found
  })
}

for (const scheme of SCHEMES) {
  it(`Integrations > Nodes lists the built-in THORChain node under its code (${scheme})`, async () => {
    const { app, chrome } = await launchShell({ scheme })
    try {
      await runPhase('visual state of the built-in THORChain node on the Integrations page', async (check) => {
        const page = await openIntegrations(app, chrome, `/type/network-node?code=${CODE}`)
        const group = page.locator('section.group', { has: page.locator('h3.group-head', { hasText: CODE }) })
        check('the THORChain node is the one provider of its code', await waitFor(async () => (await namesUnder(page, CODE)).join() === NAME), (await namesUnder(page, CODE)).join())
        check('the row says it ships with the browser', (await group.locator('.row-origin').allTextContents()).join() === 'Built in', (await group.locator('.row-origin').allTextContents()).join())
        check('the row reads Working', await waitFor(async () => (await group.locator('.row-health').allTextContents()).join() === 'Working'), (await group.locator('.row-health').allTextContents()).join())
        check('no status or Uses line is cut and no control leaves its row', await waitFor(async () => (await hiddenOrOutside(page.locator('.integrations-body'))).length === 0), (await hiddenOrOutside(page.locator('.integrations-body'))).join(' | '))
        check('the codes stand beside the chosen code at this width: the list ends before the panel begins', await sideBySide(page), 'the code list and the chosen code do not share a row of the page')
        await page.mouse.move(1230, 420)
        await state(check, app, `integrations-built-in-thornode-${scheme}`, {
          expected: 'orivon://settings/integrations is open on "Nodes", scrolled down so that the heading "THORChain network · THORNODE_NET_0_1" sits in the upper half of the page, after the heading "Bitcoin network · BTC_NET_0_1" and its one row "mempool.space (Bitcoin)" (a grip, the number 1, a dark-to-blue square mark, "Built in", "Working", a switch that is on), which stand at the top edge of the page; the window, its tab strip and the address "orivon://settings/integrations/type/network-node" stay as they are. Settings\' sidebar stays in place at the left, its one line "Integrations" highlighted with a small orange dot at its right end. Under the heading one row card: a grip of six dots, the number 1, the round turquoise mark of THORChain, the name "THORNode (Nine Realms, Liquify)" over a small grey line "Built in", the status "Working" with a green dot, a switch that is on and a round "more" button with three dots at the right end. Under it the heading "Ethereum network · ETH_NET_0_1" with one row card for Helios (the row listed under "Ethereum network · ETH_NET_0_1_READONLY", drawn again here: an empty column where the grip and the number would be, the small dark square mark of Helios, a red-orange sun, the name "Helios" over a small grey line "Built in", the status "Needs setup: Turned off for this run" in full on two lines beside an orange dot, since this run keeps the light client off, a switch that is on and a round "more" button), then "Bitcoin network · BTC_NET_0_1_READONLY" with one row card for "mempool.space (Bitcoin)", the row listed under "Bitcoin network · BTC_NET_0_1" above, drawn the same way with the mempool.space mark, a dark-to-blue square, and an empty column in place of the grip and the number, then "Gnosis network · GNOSIS_NET_0_1" with one row card for "Gnosis Chain light client" (the row listed under "Gnosis network · GNOSIS_NET_0_1_READONLY", drawn the same way as Helios: an empty column, the round violet mark of Gnosis, the name over "Built in", "Needs setup: Turned off for this run" on two lines beside an orange dot, a switch that is on). Then the small grey heading "Other nodes", with the heading "Boltz swaps · BOLTZ_NET_0_1" directly under it and its own built-in row (a grip of six dots, the number 1, the round black mark of Boltz with a yellow bolt, the name "Boltz (api.boltz.exchange)" over "Built in", "Working" with a green dot, a switch that is on), then the heading "AI model · LLM_0_1" over a dashed box reading "Nobody provides this yet" with a button "Find one" at its right end, cut off at the foot of the window. The small grey headings "Price nodes", "Network nodes" and "Chain nodes" are not in view: each stands over the first heading of its kind. Every row wears the same small grey "Web?" mark before its status, and the status of the rows that need setup reads in full on two lines, with nothing cut by an ellipsis. No row is lit as if the pointer were on it, the rows share the same left and right edges, and nothing overlaps or is cut at a side. Over each list of rows stands a slim framed box labelled "PATH" that reads what happens to a request, chips joined by arrows, and each row is a raised card with its grey "Web?" mark right after the name.',
          action: 'Opened orivon://settings/integrations on a fresh profile at the Nodes page with the THORChain node\'s code chosen in the address.'
        })
        // A half-screen window sits between the wide layout and the narrow one: no name column may collapse there.
        await prepareWindow(app, HALF)
        check('no status or Uses line is cut, no name column collapses and no control leaves its row at 960 px', await waitFor(async () => (await hiddenOrOutside(page.locator('.integrations-body'))).length === 0), (await hiddenOrOutside(page.locator('.integrations-body'))).join(' | '))
        // A narrow window: the status leaves the row's first line and takes a line of its own under the name.
        await prepareWindow(app, NARROW)
        check('no status or Uses line is cut and no control leaves its row at 700 px', await waitFor(async () => (await hiddenOrOutside(page.locator('.integrations-body'))).length === 0), (await hiddenOrOutside(page.locator('.integrations-body'))).join(' | '))
        check('the code list stands above the chosen code at 700 px', !await sideBySide(page), 'the code list and the chosen code still share a row of the page')
        // The narrow layout scrolls the whole Settings frame, strip included, not the column: choosing a code brings its panel to the top of the window.
        await chooseCode(page, 'ETHFS_0_1')
        check('the chosen code is the EthFS node\'s, in the address and on the page', page.url().endsWith('/type/network-node?code=ETHFS_0_1') && await page.locator('.code-detail .code-chip', { hasText: 'ETHFS_0_1' }).count() === 1, page.url())
        await state(check, app, `integrations-built-in-needs-setup-narrow-${scheme}`, {
          expected: 'orivon://settings/integrations at 700 by 800, scrolled so that the heading "EthFS · ETHFS_0_1" stands at the top of the page: the window, its tab strip and a toolbar whose address is cut short stay as they are, and the Settings frame, which scrolls as one at this width, has scrolled its strip of sections and the page heading out of view above the page. The page is one column of row cards under small grey headings. Under "EthFS · ETHFS_0_1" one row: a grip of six dots, the number 1, an Ethereum mark, the name "EthFS" over "Built in" and "Uses ETH_NET_0_1: nothing answers it, ETH_0_1", the words "ETH_NET_0_1: nothing answers it" amber (a dark amber in the light scheme) and the rest grey, a switch that is on and a round "more" button, all on the first line; under them, on a line of its own that starts at the left of the box, an orange dot with the grey words "Needs setup: no Ethereum node", whole. Under "IPFS · IPFS_0_2" the row of "Orivon\'s IPFS node" (an empty column where the grip and the number would be, a teal cube) and under "Swarm · SWARM_0_2" the row of "Orivon\'s Swarm node" (a black and white mark), each with a green dot and "Working" on its own line. Then the small grey heading "Chain nodes" with the heading "Ethereum network · ETH_NET_0_1_READONLY" directly under it and the row of Helios (a grip and the number 1, the small dark square mark, "Helios" over "Built in") with an orange dot and "Needs setup: Turned off for this run" on its own line; under "Gnosis network · GNOSIS_NET_0_1_READONLY" the row of "Gnosis Chain light client" (a round violet mark) with the same orange dot and words on its own line; and the top of the heading "Bitcoin network · BTC_NET_0_1" at the foot of the window. Every status is read in full: no word is cut and no ellipsis is drawn. No row is lit as if the pointer were on it, the rows share the same left and right edges, and the switches and "more" buttons stay inside their boxes. Over each list of rows stands a slim framed box labelled "PATH" that reads what happens to a request, chips joined by arrows, and each row is a raised card with its grey "Web?" mark right after the name.',
          action: 'Made the window 700 by 800 and chose the EthFS node\'s code on orivon://settings/integrations, still on "Nodes".'
        }, NARROW)
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)
}
