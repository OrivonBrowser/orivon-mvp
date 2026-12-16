// Visual QA of orivon://settings/integrations on its Nodes list as the browser ships it, on a fresh profile with nothing seeded: the
// THORChain node the browser comes with (the row its packet adds at the first start) as the one provider of its own code, named by the site it was added from and working, in light and in dark,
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
  it(`Integrations > Nodes lists the THORChain node under its code (${scheme})`, async () => {
    const { app, chrome } = await launchShell({ scheme })
    try {
      await runPhase('visual state of the THORChain node on the Integrations page', async (check) => {
        const page = await openIntegrations(app, chrome, `/type/network-node?code=${CODE}`)
        const group = page.locator('section.group', { has: page.locator('h3.group-head', { hasText: CODE }) })
        check('the THORChain node is the one provider of its code', await waitFor(async () => (await namesUnder(page, CODE)).join() === NAME), (await namesUnder(page, CODE)).join())
        check('the row says which site it was added from', (await group.locator('.row-origin').allTextContents()).join() === 'thorchain.orivon.eth', (await group.locator('.row-origin').allTextContents()).join())
        check('the row reads Working', await waitFor(async () => (await group.locator('.row-health').allTextContents()).join() === 'Working'), (await group.locator('.row-health').allTextContents()).join())
        check('no status or Uses line is cut and no control leaves its row', await waitFor(async () => (await hiddenOrOutside(page.locator('.integrations-body'))).length === 0), (await hiddenOrOutside(page.locator('.integrations-body'))).join(' | '))
        check('the codes stand beside the chosen code at this width: the list ends before the panel begins', await sideBySide(page), 'the code list and the chosen code do not share a row of the page')
        await page.mouse.move(1230, 420)
        await state(check, app, `integrations-built-in-thornode-${scheme}`, {
          expected: 'orivon://settings/integrations/type/network-node?code=THORNODE_NET_0_1 is open on "Nodes" under Settings: the window, its tab strip and the address stay as they are. In the Settings sidebar the one line "Integrations" (a network glyph) is highlighted with a small orange dot at its right end, and no line is nested under it. In the pane a small link "Integrations" with a chevron pointing left stands before "Nodes", then the title "NODES" in large capitals with its count pill and a glyph tile, a line of description and, at the right, the button "Add from a site...". Under them a framed box labelled "PATH" reads a request for THORNODE_NET_0_1: "A site asks for THORNODE_NET_0_1", the chip "THORNode (Nine Realms, Liquify)" with the THORChain mark lit as the first and, on a second line, "answered by THORNode (Nine Realms, Liquify)" in a green-outlined chip. Below the box two columns stand side by side. At the left a framed list of codes under the small grey heading "Price nodes" ("Ether price" and "Bitcoin price", each with the blue Chainlink logo, its code and "Chainlink prices"), then "Network nodes" with three "IPFS" lines (IPFS_0_1, IPFS_0_2 and IPFS_0_3, each with its teal cube, its code, "Nothing is on" and a chevron) and more lines below, cut by the foot of the window; no line is raised, because the chosen code, THORChain network, is further down the list. At the right a framed panel with small accent corners: a glyph tile, the title "THORCHAIN NETWORK" in large capitals and a boxed chip "THORNODE_NET_0_1"; "What it serves" with "Quote a swap, read the vaults and follow a deposit on THORChain. Only the browser\'s own payments ask it: a site\'s ask for it is answered as for a code nothing defines." on three lines; a dashed rule; "Providers, in the order they are asked" with "One provider" at its right; then one raised card: a grip, the number 1, the THORChain mark (a teal lightning bolt), the name "THORNode (Nine Realms, Liquify)" in the accent colour on two lines with a grey "Web?" mark and "thorchain.orivon.eth" under it, an on switch and three dots at the right and, on a line of its own, a green dot with "Working". Under the card "This code has one provider, so there is nothing to put in order. Turn it off and sites get no answer for it." Nothing is cut, no control leaves its card, and no card is lit as if the pointer were on it.',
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
          expected: 'orivon://settings/integrations/type/network-node?code=ETHFS_0_1 at 700 by 800, scrolled down so that the foot of the list of codes and the whole panel of the chosen code are in view: the window, its tab strip and a toolbar whose address is cut short stay as they are, and the page is one column, the list of codes above the panel. The end of the list shows a line cut by the top of the window that ends "Nobody provides this yet", the small grey heading "Other nodes" and the lines "Boltz swaps" (its provider "Boltz (api.boltz.exchange)"), "Pinning service" (a teal cube, PINNING_0_1) and "AI model" (a letter tile "A" and "Nobody provides this yet"), each with its mark, its code, its provider\'s name and a chevron, inside a framed box. Under it the framed panel with small accent corners: a glyph tile, the title "ETHFS" in large capitals and a boxed chip "ETHFS_0_1"; "What it serves" with "Read files kept on Ethereum in EthFS, and store files there with transactions you sign."; a dashed rule; "Providers, in the order they are asked" with "One provider" at its right; one raised card with a grip, the number 1, the Ethereum diamond, the name "EthFS" in the accent colour with a grey "Web?" mark after it, "ethfs.orivon.eth" under it as the site the node was added from, and the line "Uses ETH_NET_0_1_READONLY: nothing answers it, ETH_0_1_PLAN" on two lines, the first code in amber (a dark amber in the light scheme) because this run keeps the light client off and the second in the ordinary grey because the wallet answers it, an on switch and three dots at the right and, on a line of its own, an orange dot with "Needs setup: no Ethereum node" read in full. Under the card "This code has one provider, so there is nothing to put in order. Turn it off and sites get no answer for it." Nothing overlaps, nothing is cut and no control leaves its card.',
          action: 'Made the window 700 by 800 and chose the EthFS node\'s code on orivon://settings/integrations, still on "Nodes".'
        }, NARROW)
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)
}
