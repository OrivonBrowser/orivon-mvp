// Visual QA of the index of orivon://settings/integrations: Settings' one line for Integrations, lit, and in the page the
// section's places as rows (glyph, name, count, chevron, an amber dot where something needs the person) in two groups, and one
// place under its "< Integrations" link, in a wide window and in a narrow one, in light and in dark, audited, compared with a
// machine-local pixel baseline and written to qa-artifacts/latest/states/ for a reader (npm run qa:report lists them).
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { runPhase } from '../support/e2e-helpers.js'
import { ALL_BUILT_INS, MINE, CODE, backLink, describeBuiltIns, installedRow, openFromIndex, openIntegrations, redraw, scrollSidebarTo, seedInstalled, sidebarDots, turnOff } from '../support/integrations-page-support.js'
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

const WIDE = { width: 1280, height: 800 }
const NARROW = { width: 700, height: 800 }
const SITE_ORIGIN = 'https://site.example'

async function state (check: Check, app: ElectronApplication, name: string, spec: StateSpec, size = WIDE): Promise<void> {
  await prepareWindow(app, size)
  checkState(check, await captureState(app, name, spec))
}

/** Whether Settings' line for Integrations stands whole inside the part of the sidebar that shows (the list at 1280 px, the strip at 700 px). */
const lineInView = async (page: Page): Promise<boolean> => await page.evaluate(() => {
  const line = document.querySelector('.nav-item.current')?.getBoundingClientRect()
  const shown = document.querySelector('.nav-scroll')?.getBoundingClientRect()
  return line !== undefined && shown !== undefined && line.left >= shown.left - 1 && line.right <= shown.right + 1 && line.top >= shown.top - 1 && line.bottom <= shown.bottom + 1
})

for (const scheme of SCHEMES) {
  it(`orivon://settings/integrations opens on the index of its places, with Settings' one line for it lit and the dot where something needs the person, wide and narrow (${scheme})`, async () => {
    const { app, chrome } = await launchShell({ scheme, seedProfile: (dir: string) => { seedInstalled(dir, [installedRow(MINE, CODE)]) } })
    try {
      await runPhase('visual states of the index of Integrations', async (check) => {
        await describeBuiltIns(app, ALL_BUILT_INS)
        const page = await openIntegrations(app, chrome)
        await turnOff(app, { [`${SITE_ORIGIN}#mine`]: 'It sent addresses away.' })
        await redraw(page)
        check('the index lists twenty rows in two lists, Health alone in the second', await waitFor(async () => (await page.locator('a.index-row').count()) === 20 && (await page.locator('ul.index-list').count()) === 2))
        check('the dot is on the line of Settings and on the Health row, and on no other row', await waitFor(async () => await sidebarDots(page) === 1 && (await page.locator('a.index-row .dot.warn').count()) === 1))
        check('no link back to the index is drawn over the index', await backLink(page).count() === 0)
        await prepareWindow(app, WIDE)
        await scrollSidebarTo(page)
        check('the line for Integrations stands whole in the sidebar', await lineInView(page))
        await page.mouse.move(1270, 20)
        await state(check, app, `integrations-index-${scheme}`, {
          expected: 'orivon://settings/integrations is open on its index in a 1280 by 800 window; the window, its tab strip and the address "orivon://settings/integrations" stay as they are. In the Settings sidebar, whose list is scrolled to its end under the search box, the one line "Integrations" (a network glyph) is highlighted with a small orange dot at its right end, with "Web3sites" above it and "Web3" below it, and no line is nested under it. The pane shows the heading "Integrations" with the grey line "What your browser uses for each job. Sites ask for these; you choose who answers." and the button "Add from a site..." at the right of the heading; no link "Integrations" stands over it. Below, one bordered list in a column of its own has a row for each of Network nodes (13), Name resolution (2), Loading (no count), Scores (1), Tunnel (2), Catalogue (1), Search (9), Dashboard (3), Link schemes (4), Protocols (1), AI agent (1) and Models (no count), the next row cut off by the window foot. Each row has a small outline glyph at the left, its label, its count in grey near the right end where it has one and a thin chevron pointing right at the right end; the rows are separated by thin lines, are all of one height and share the same left and right edges. No row is lit as if the pointer were on it, and nothing overlaps or is cut except by the window foot.',
          action: 'Described three built-ins for one code, started with an installed integration for it that Orivon then turned off, opened orivon://settings/integrations and scrolled the Settings sidebar\'s list to its end.'
        })
        await page.evaluate(() => { document.querySelector('.content')?.scrollTo(0, document.querySelector('.content')?.scrollHeight ?? 0) })
        await state(check, app, `integrations-index-end-${scheme}`, {
          expected: 'The same index scrolled to its foot, with the Settings sidebar as before. The first list ends with Tunnel (2), Catalogue (1), Search (9), Dashboard (3), Link schemes (4), Protocols (1), AI agent (1), Models (no count), Payments (4), Standards (33), Accounts (2), Crypto (4), Address lists (10), Extensions (1) and Libraries (no count), and below it, after a gap, a second bordered list of the same width holds one row, Health, with a pulse line glyph, a small orange dot after its name and a thin chevron pointing right at the right end; the first rows are scrolled out above. Rows are drawn as in the state before, no row is lit as if the pointer were on it and nothing overlaps or is cut.',
          action: 'Scrolled the index of orivon://settings/integrations to its foot.'
        })
        await prepareWindow(app, NARROW)
        await redraw(page)
        check('the line for Integrations stands whole in the strip', await waitFor(async () => await lineInView(page)))
        // The corner marks of a tile sit outside its box by design, so the tile's own scroll width says nothing: what is measured is each part drawn inside it.
        check('the narrow index keeps every tile whole in one column', (await page.locator('a.index-row').evaluateAll((rows) => rows.every((row) => {
          const box = row.getBoundingClientRect()
          return [...row.querySelectorAll('*')].every((part) => { const at = part.getBoundingClientRect(); return at.left >= box.left - 1 && at.right <= box.right + 1 })
        }))))
        await page.evaluate(() => { window.scrollTo(0, 0); document.querySelector('.content')?.scrollTo(0, 0) })
        await page.mouse.move(690, 8)
        await state(check, app, `integrations-index-narrow-${scheme}`, {
          expected: 'orivon://settings/integrations at 700 by 800: the window, its tab strip and a toolbar whose address is cut short stay as they are. Settings\' sidebar is a strip along the top: the heading "Settings", the search box and one row of section lines scrolled sideways so that the line "Integrations" (a network glyph, highlighted, with a small orange dot at its right end) is in view with "Passwords" and "Web3sites" before it and "Web3" and "Performance" after it. Under a thin line the page is one column: the heading "Integrations" with its grey line, the button "Add from a site..." under them at the left, then one bordered list the width of the page with its first rows in view, Network nodes (13), Name resolution (2), Loading (no count), Scores (1), Tunnel (2), Catalogue (1), Search (9) and Dashboard (3), the next row cut by the window foot, each row with its glyph, its label, its count where it has one and a chevron on one line, none wrapped or cut. No row is lit as if the pointer were on it and no link bubble shows at the foot.',
          action: 'Made the window 700 by 800, where Settings\' sidebar becomes a strip, and scrolled orivon://settings/integrations to its top.'
        }, NARROW)
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)

  it(`orivon://settings/integrations shows a place under the link back to the index, wide and narrow (${scheme})`, async () => {
    const { app, chrome } = await launchShell({ scheme })
    try {
      await runPhase('visual states of a place of Integrations under its link', async (check) => {
        await describeBuiltIns(app, ALL_BUILT_INS)
        const page = await openIntegrations(app, chrome)
        await openFromIndex(page, 'Tunnel', true)
        check('the link back is drawn over the title and the index is gone', await backLink(page).isVisible() && (await page.locator('a.index-row').count()) === 0)
        check('the link reads Integrations and is named as the way back', (await backLink(page).textContent()) === 'Integrations' && (await backLink(page).getAttribute('aria-label')) === 'Back to Integrations')
        check('Settings\' line for Integrations is marked and carries the dot, the light client being off', await waitFor(async () => await sidebarDots(page) === 1))
        await scrollSidebarTo(page)
        await page.mouse.move(1270, 20)
        await state(check, app, `integrations-index-place-${scheme}`, {
          expected: 'orivon://settings/integrations/type/tunnel is open on the Tunnel place in a 1280 by 800 window; the address reads so and the Back arrow of the toolbar is active, since the place was reached from the index. In the Settings sidebar, whose list is scrolled to its end under the search box, the one line "Integrations" is highlighted with a small orange dot at its right end and no line is nested under it. The pane shows the heading "Integrations" with its grey line and the button "Add from a site..." at the right, under them a small link "Integrations" in the accent colour with a chevron pointing left before it, then the title "Tunnel" with the grey line "A tunnel carries your traffic. One is used for the whole browser, and a site can have its own.", the small grey heading "The whole browser" and one boxed list of two rows: "Nym mixnet" (a green tile with the letter N, "Built in" under the name, a grey "Web?" mark, "Working" with a green dot, a green "Default" chip and a round "more" button) and "Your own SOCKS5 address" (the Orivon mark, "Built in", a grey "Web?" mark, "Not the one in use" with a grey dot, a button "Make default" and the "more" button). No row of the index is drawn, no row is lit as if the pointer were on it and nothing overlaps or is cut.',
          action: 'Opened orivon://settings/integrations, pressed the Tunnel row of its index and scrolled the Settings sidebar\'s list to its end.'
        })
        await prepareWindow(app, NARROW)
        await redraw(page)
        check('the line for Integrations stands whole in the strip and the link back is still over the title', await waitFor(async () => await lineInView(page) && await backLink(page).isVisible()))
        await page.evaluate(() => { window.scrollTo(0, 0); document.querySelector('.content')?.scrollTo(0, 0) })
        await page.mouse.move(690, 8)
        await state(check, app, `integrations-index-place-narrow-${scheme}`, {
          expected: 'orivon://settings/integrations/type/tunnel at 700 by 800: the window, its tab strip and a toolbar whose address is cut short stay as they are. Settings\' sidebar is a strip along the top with the line "Integrations" (highlighted, with a small orange dot at its right end) in view among the section lines. Under a thin line the page is one column: the heading "Integrations" with its grey line, the button "Add from a site..." under them at the left, the small link "Integrations" in the accent colour with a chevron pointing left before it, the title "Tunnel" with its grey line on one line, the small grey heading "The whole browser" and one boxed list of two rows, each with its tile, its name over "Built in", a grey "Web?" mark and its control on the first line (a green "Default" chip, or a button "Make default", and a round "more" button) and its status on a line of its own under the name ("Working" with a green dot, "Not the one in use" with a grey dot). No row is lit as if the pointer were on it and nothing overlaps or is cut.',
          action: 'Made the window 700 by 800 with the Tunnel place of orivon://settings/integrations open, and scrolled it to its top.'
        }, NARROW)
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)
}
