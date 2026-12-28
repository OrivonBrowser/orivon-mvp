// Visual QA of orivon://settings/integrations on its Name resolution list: the names ending .eth with Orivon's own ENS resolver first, a
// second resolver below it, and Orivon, the built-in engine, tagged Built in engine, every row with its grip, and the group Every other name
// with Orivon alone and its switch locked, in a wide window and in a narrow one, in light and in dark, audited, compared with a
// machine-local pixel baseline and written to qa-artifacts/latest/states/ for a reader (npm run qa:report lists them).
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.
import type { ElectronApplication, Locator } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { runPhase } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { RESOLVER, describeBuiltIns, namesUnder, openIntegrations } from '../support/integrations-page-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { captureState, checkState, prepareWindow, type Check, type StateSpec } from '../support/qa-visual.js'
import { waitFor } from '../support/smoke-helpers.mjs'

const requested = (process.env['ORIVON_QA_SCHEMES'] ?? 'light,dark').split(',').map((s) => s.trim())
const SCHEMES = requested.filter((s): s is 'light' | 'dark' => s === 'light' || s === 'dark')
if (SCHEMES.length === 0 || SCHEMES.length !== requested.length) {
  throw new Error(`ORIVON_QA_SCHEMES must list "light" and/or "dark", comma-separated; got "${process.env['ORIVON_QA_SCHEMES'] ?? ''}"`)
}

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

const HEADING = 'Names ending .eth'
const ENS = "Orivon's ENS resolver"
const ENGINE = 'Orivon'
const NARROW = { width: 700, height: 800 }

async function state (check: Check, app: ElectronApplication, name: string, spec: StateSpec, size?: { width: number, height: number }): Promise<void> {
  await prepareWindow(app, size)
  checkState(check, await captureState(app, name, spec))
}

/** Where a row of the page hides its words or loses its place: the tag of the engine row is read whole, and a switch and a menu stay inside their row. */
async function hiddenOrOutside (body: Locator): Promise<string[]> {
  return await body.evaluate((root) => {
    const found: string[] = []
    for (const row of root.querySelectorAll<HTMLElement>('.irow')) {
      const box = row.getBoundingClientRect()
      for (const cell of row.querySelectorAll<HTMLElement>('.row-note, .row-health > span:not(.dot), .row-uses, .row-uses-warn')) {
        if (getComputedStyle(cell).textOverflow === 'ellipsis' || cell.scrollWidth > cell.clientWidth) found.push(`cut: ${cell.textContent ?? ''}`)
      }
      const name = row.querySelector<HTMLElement>('.row-main')
      if (name !== null && name.getBoundingClientRect().width < 120) found.push(`name column collapsed: ${name.textContent ?? ''}`)
      for (const control of row.querySelectorAll<HTMLElement>('.row-control, .btn.icon, .drag-grip')) {
        const at = control.getBoundingClientRect()
        if (at.left < box.left || at.right > box.right || at.top < box.top || at.bottom > box.bottom) found.push(`outside its row: ${control.className}`)
      }
    }
    return found
  })
}

for (const scheme of SCHEMES) {
  it(`Integrations > Name resolution lists Orivon, the built-in engine, in every group, and pins no resolver first for .eth, wide and narrow (${scheme})`, async () => {
    const { app, chrome } = await launchShell({ scheme })
    try {
      await runPhase('visual state of the Name resolution list', async (check) => {
        await describeBuiltIns(app, [RESOLVER])
        const page = await openIntegrations(app, chrome, '/type/name-resolution')
        const group = page.locator('section.group', { has: page.locator('h3.group-head', { hasText: HEADING }) })
        check('ENS is the first row of .eth, the second resolver and Orivon follow', await waitFor(async () => (await namesUnder(page, HEADING)).join() === [ENS, 'Second resolver', ENGINE].join()), (await namesUnder(page, HEADING)).join())
        check('every row of .eth has a grip and none a pin', await group.locator('.irow').count() === 3 && await group.locator('.drag-grip').count() === 3 && await page.locator('.pin-mark').count() === 0)
        const engine = group.locator('.irow').nth(2)
        check('the Orivon row is tagged Built in engine, whole', (await engine.locator('.row-origin').textContent()) === 'Built in engine')
        check('Every other name lists Orivon alone, with its switch on and locked', await waitFor(async () => (await namesUnder(page, 'Every other name')).join() === ENGINE) &&
          await page.locator('section.group', { has: page.locator('h3.group-head', { hasText: 'Every other name' }) }).locator('.switch input').isDisabled())
        check('nothing is cut and no control leaves its row at 1280 px', (await hiddenOrOutside(page.locator('.integrations-body'))).length === 0, (await hiddenOrOutside(page.locator('.integrations-body'))).join(' | '))
        await page.evaluate(() => { document.querySelector('.content')?.scrollTo(0, 0) })
        await page.mouse.move(1270, 20)
        await state(check, app, `integrations-name-resolution-engine-${scheme}`, {
          expected: 'orivon://settings/integrations/type/name-resolution is open on "Name resolution" in a 1280 by 800 window, with Settings\' sidebar at the left (its one line "Integrations" highlighted with a small orange dot at its right end). The content starts with the way back, a small link "Integrations" with a chevron pointing left before it and "/ Name resolution" after it, then the title "Name resolution" in large condensed capitals with a round count and a glyph in a small tile and, at the far right of that line, the button "Add from a site...", then its grey paragraph, which ends with "Orivon, the built-in engine, takes whatever no resolver above it answers: it looks the name up on the internet\'s DNS, or, when the site goes through your proxy or a tunnel, lets that proxy or tunnel look it up.". Under it the small grey heading "Names ending .eth" sits over three row cards, each with a grip of six dots and its number, 1, 2 and 3, and no pin anywhere. Row 1: the ENS package\'s mark (a white diamond on a blue tile), the name "Orivon\'s ENS resolver" over "ens.orivon.eth", a "Uses ETH_NET_0_1_READONLY: nothing answers it" line whose first words are red-brown (orange in the dark scheme) because this run keeps the light client off, the orange-dotted status "Needs setup: no Ethereum node", a switch that is on and a round "more" button. Row 2: a tile with the letter S, "Second resolver" over "Built in", the green-dotted status "Working", a switch and the "more" button. Row 3: a tile with the letter O, the name "Orivon" over a small outlined pill "Built in engine", no "Web?" mark, "Working", a switch that is on and the "more" button. Under the three cards stands the link "Back to built-in". Below, after the box of each other namespace that a package of the browser serves, the small grey heading "Every other name" sits over one row card: a grip, the number 1, the tile O, "Orivon" with its pill "Built in engine", "Working", a switch that is on but paler than the others (locked) and the "more" button. All rows share the same left and right edges, and nothing overlaps or is cut. Over each list of rows stands a slim framed box labelled "PATH" that reads what happens to a request, chips joined by arrows, and each row is a raised card with its grey "Web?" mark right after the name.',
          action: 'Described one built-in resolver for .eth beside the ENS resolver the browser ships, opened orivon://settings/integrations/type/name-resolution and moved the pointer out of the way.'
        })
        await prepareWindow(app, NARROW)
        check('nothing is cut and no control leaves its row at 700 px', await waitFor(async () => (await hiddenOrOutside(page.locator('.integrations-body'))).length === 0), (await hiddenOrOutside(page.locator('.integrations-body'))).join(' | '))
        await page.locator('section.group', { has: page.locator('h3.group-head', { hasText: 'Every other name' }) }).evaluate((element) => { element.scrollIntoView({ block: 'end' }) })
        await page.mouse.move(690, 20)
        await state(check, app, `integrations-name-resolution-engine-narrow-${scheme}`, {
          expected: 'orivon://settings/integrations/type/name-resolution at 700 by 800, scrolled to the end of the list: the window, its tab strip and a toolbar whose address is cut short stay as they are, and Settings\' sidebar has scrolled out of view above the page. The page is one column, scrolled so that the way back, the title with its count and glyph, the button "Add from a site...", its grey paragraph and the first two cards of the first box are above the toolbar edge and only that box\'s third card shows at the top. The box is headed "Names ending .eth" and holds three row cards, each with a grip and its number 1, 2 and 3: "Orivon\'s ENS resolver" with the ENS package\'s mark (a white diamond on a blue tile), "ens.orivon.eth", the red-brown (orange in the dark scheme) "Uses ETH_NET_0_1_READONLY: nothing answers it" line, a switch and the "more" button, its orange-dotted status "Needs setup: no Ethereum node" on a line of its own; "Second resolver" with a tile S, "Built in", a switch, "Working" on a line of its own; and "Orivon" with a tile O and a small outlined pill "Built in engine", a switch and "Working" on a line of its own. Under them stands the link "Back to built-in", then the box of each other namespace that a package of the browser serves, and under the last the small grey heading "Every other name" sits over one row card: a grip, the number 1, the tile O, "Orivon" with its pill "Built in engine", a paler switch (locked), the "more" button and "Working" on a line of its own, the bottom of the box at the foot of the window. The words are whole, the grips share one column and nothing overlaps or is cut. Over each list of rows stands a slim framed box labelled "PATH" that reads what happens to a request, chips joined by arrows, and each row is a raised card with its grey "Web?" mark right after the name.',
          action: 'Made the window 700 by 800 and scrolled orivon://settings/integrations/type/name-resolution to the end of its list.'
        }, NARROW)
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)
}
