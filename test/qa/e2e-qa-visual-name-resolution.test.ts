// Visual QA of orivon://settings/integrations on its Name resolution list: the names ending .eth with Orivon's own ENS resolver first, a pin
// where its grip would be and the reason it is asked first beside it, and a second resolver below it with its grip, in a wide window and in a
// narrow one, in light and in dark, audited, compared with a machine-local pixel baseline and written to qa-artifacts/latest/states/ for a
// reader (npm run qa:report lists them).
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
const NARROW = { width: 700, height: 800 }

async function state (check: Check, app: ElectronApplication, name: string, spec: StateSpec, size?: { width: number, height: number }): Promise<void> {
  await prepareWindow(app, size)
  checkState(check, await captureState(app, name, spec))
}

/** Where a row of the page hides its words or loses its place: the reason beside the pinned row is read whole, and a switch and a menu stay inside their row. */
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
      for (const control of row.querySelectorAll<HTMLElement>('.row-control, .btn.icon, .pin-mark, .drag-grip')) {
        const at = control.getBoundingClientRect()
        if (at.left < box.left || at.right > box.right || at.top < box.top || at.bottom > box.bottom) found.push(`outside its row: ${control.className}`)
      }
    }
    return found
  })
}

for (const scheme of SCHEMES) {
  it(`Integrations > Name resolution keeps Orivon's own ENS resolver first for .eth, with the reason beside it, wide and narrow (${scheme})`, async () => {
    const { app, chrome } = await launchShell({ scheme })
    try {
      await runPhase('visual state of the Name resolution list', async (check) => {
        await describeBuiltIns(app, [RESOLVER])
        const page = await openIntegrations(app, chrome, '/type/name-resolution')
        const group = page.locator('section.group', { has: page.locator('h3.group-head', { hasText: HEADING }) })
        check('ENS is the first row of .eth and the second resolver is below it', await waitFor(async () => (await namesUnder(page, HEADING)).join() === [ENS, 'Second resolver'].join()), (await namesUnder(page, HEADING)).join())
        const ens = group.locator('.irow').first()
        check('the first row has a pin and no grip, and the second a grip and no pin', await ens.locator('.pin-mark').count() === 1 && await ens.locator('.drag-grip').count() === 0 &&
          await group.locator('.irow').nth(1).locator('.drag-grip').count() === 1 && await group.locator('.irow').nth(1).locator('.pin-mark').count() === 0)
        check('the reason is beside the first row, whole', (await ens.locator('.row-note').textContent()) === '· Asked first for .eth names, so a resolver you add cannot answer in place of the real ENS name.')
        check('nothing is cut and no control leaves its row at 1280 px', (await hiddenOrOutside(page.locator('.integrations-body'))).length === 0, (await hiddenOrOutside(page.locator('.integrations-body'))).join(' | '))
        await page.evaluate(() => { document.querySelector('.content')?.scrollTo(0, 0) })
        await page.mouse.move(1270, 20)
        await state(check, app, `integrations-name-resolution-pinned-${scheme}`, {
          expected: 'orivon://settings/integrations/type/name-resolution is open on "Name resolution" in a 1280 by 800 window, with Settings\' sidebar at the left (its one line "Integrations" highlighted with a small orange dot at its right end, no line nested under it). The content shows the heading "Integrations" with its grey line and the button "Add from a site..." at the right, under them a small link "Integrations" with a chevron pointing left before it, then the title "Name resolution", its grey line "Name resolvers turn names such as vitalik.eth into the records that say where a site is. The first one that answers is used.", then the small grey heading "Names ending .eth" over two boxed rows. The first row has, where a grip of six dots would be, a small pin (an outline pin, grey, not draggable) and the number 1, then a tile, the name "Orivon\'s ENS resolver" over the grey words "Built in" and, on a line of its own, the grey sentence "· Asked first for .eth names, so a resolver you add cannot answer in place of the real ENS name." read whole, then under them the grey line "Uses ETH_NET_0_1_READONLY: nothing answers it" with its last words in amber (a dark amber in the light scheme), because this run keeps the light client off, then a grey "Web?" mark, the amber-dotted status "Needs setup: no Ethereum node", a switch and a round "more" button. The second row has a grip of six dots, the number 2, the name "Second resolver" over "Built in", a "Web?" mark, its status, a switch and the "more" button. Both rows share the same left and right edges, the pin sits level with the grips below it, and nothing overlaps or is cut.',
          action: 'Described one built-in resolver for .eth beside the ENS resolver the browser ships, opened orivon://settings/integrations/type/name-resolution and moved the pointer out of the way.'
        })
        await prepareWindow(app, NARROW)
        check('nothing is cut and no control leaves its row at 700 px', await waitFor(async () => (await hiddenOrOutside(page.locator('.integrations-body'))).length === 0), (await hiddenOrOutside(page.locator('.integrations-body'))).join(' | '))
        await page.evaluate(() => { window.scrollTo(0, 0); document.querySelector('.content')?.scrollTo(0, 0) })
        await state(check, app, `integrations-name-resolution-pinned-narrow-${scheme}`, {
          expected: 'orivon://settings/integrations/type/name-resolution at 700 by 800: the window, its tab strip and a toolbar whose address is cut short stay as they are, and Settings\' sidebar is a strip above the page, a search box over one row of section lines at its start. The page is one column: the heading "Integrations" with its grey line, the button "Add from a site..." under them, a small link "Integrations" with a chevron pointing left before it, then the title "Name resolution", its grey line, the small grey heading "Names ending .eth" and two boxed rows. The first row has a pin in place of a grip, the number 1, the name "Orivon\'s ENS resolver" over "Built in" and the grey sentence "· Asked first for .eth names, so a resolver you add cannot answer in place of the real ENS name." wrapped inside the row on as many lines as it needs, then the amber (a dark amber in the light scheme) "Uses ETH_NET_0_1_READONLY: nothing answers it" line, and its status ("Needs setup: no Ethereum node", on a line of its own under the name), switch and "more" button. The second row has a grip and the number 2, "Second resolver" over "Built in" and its green-dotted status "Working" on a line of its own. The words are whole, the pin and the grips share one column and nothing overlaps or is cut.',
          action: 'Made the window 700 by 800 and scrolled orivon://settings/integrations/type/name-resolution to its top.'
        }, NARROW)
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)
}
