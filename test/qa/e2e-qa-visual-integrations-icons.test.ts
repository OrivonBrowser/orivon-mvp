// Visual QA of the icons of the Integrations section of Settings: the section's own mark in Settings' sidebar (the network
// glyph, not the puzzle of Extensions) and one glyph for each row of the section's index, in light and in dark, at the usual
// width and at a narrow one where Settings' sidebar becomes a strip. Audited, compared with a machine-local pixel baseline and
// written to qa-artifacts/latest/states/ for a reader (npm run qa:report lists them).
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { runPhase } from '../support/e2e-helpers.js'
import { ALL_BUILT_INS, describeBuiltIns, openIntegrations, redraw, scrollSidebarTo } from '../support/integrations-page-support.js'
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

/** The rows of the index: Network nodes to Libraries, then Health. */
const ROWS = 20

/** Tall enough for most rows of the index to stand in the pane at once; the second state scrolls to the rest. */
const TALL = { width: 1280, height: 900 }

async function state (check: Check, app: ElectronApplication, name: string, spec: StateSpec): Promise<void> {
  checkState(check, await captureState(app, name, spec))
}

interface Glyph { id: string, tag: string, width: number, height: number, shape: string }

/** What each tile of the index draws before its label (its glyph, in the square at the tile's left), as the page lays it out. */
const rowGlyphs = async (page: Page): Promise<Glyph[]> => await page.locator('a.index-row').evaluateAll((links) => links.map((link) => {
  const first = link.querySelector('.pwo-tg')?.firstElementChild ?? null
  const box = first?.getBoundingClientRect()
  return { id: (link as HTMLElement).dataset['focus'] ?? '', tag: first?.tagName.toLowerCase() ?? '', width: box?.width ?? 0, height: box?.height ?? 0, shape: first?.innerHTML ?? '' }
}))

/** The glyphs once each of them has a size: a page that has just become narrow can measure every glyph 0 by 0 while it lays itself out. */
async function laidOutGlyphs (page: Page): Promise<Glyph[]> {
  await waitFor(async () => (await rowGlyphs(page)).every((glyph) => glyph.width > 0 && glyph.height > 0))
  return await rowGlyphs(page)
}

const sectionShape = async (page: Page): Promise<string> => await page.locator('.nav-item.current > svg').first().evaluate((svg) => svg.innerHTML)

function checkGlyphs (check: Check, glyphs: readonly Glyph[], section: string): void {
  check(`the index has ${String(ROWS)} rows`, glyphs.length === ROWS, String(glyphs.length))
  check('each row draws an svg before its label, 18 by 18', glyphs.every((glyph) => glyph.tag === 'svg' && glyph.width === 18 && glyph.height === 18), JSON.stringify(glyphs.map((glyph) => [glyph.id, glyph.tag, glyph.width, glyph.height])))
  check('no two rows draw the same glyph', new Set(glyphs.map((glyph) => glyph.shape)).size === glyphs.length)
  check('the section itself does not wear the puzzle of Extensions', section !== glyphs.find((glyph) => glyph.id === 'index:extension')?.shape && section.length > 0)
}

for (const scheme of SCHEMES) {
  it(`orivon://settings/integrations gives each row of its index an icon of its own, and the section's line a mark that is not the puzzle (${scheme})`, async () => {
    const { app, chrome } = await launchShell({ scheme })
    try {
      await runPhase('visual state of the icons of the Integrations index', async (check) => {
        await describeBuiltIns(app, ALL_BUILT_INS)
        await prepareWindow(app, TALL)
        const page = await openIntegrations(app, chrome)
        checkGlyphs(check, await laidOutGlyphs(page), await sectionShape(page))
        await scrollSidebarTo(page)
        await page.mouse.move(1230, 420)
        await state(check, app, `integrations-icons-${scheme}`, {
          expected: 'orivon://settings/integrations is open on its index in a 1280 by 900 window. In the Settings sidebar the one line "Integrations" is highlighted, with a small network glyph (three squares joined by a bar) before its name and a small orange dot at its right end, and no line is nested under it. The content shows the heading "Integrations" with its grey line and the button "Add from a site..." at the right, then one bordered list with a row for each type, each with a small outline glyph before its label, the label, a small count near the right end except for Loading, and a thin chevron pointing right at the right end: Network nodes (the same network glyph as the sidebar line, count 11), Name resolution (an at sign), Loading (a numbered list), Scores (a shield with a tick), Tunnel (an arch), Catalogue (an open book), Search (a magnifying glass), Dashboard (four panels), Link schemes (a chain link), Protocols (a globe), AI agent (sparkles), Models (a chip), Payments (a card) and Standards (a badge with a tick), the next row cut off by the window foot. All glyphs have one size, one stroke weight and the dim ink colour of the page, readable on this theme. The rows are all of one height, labels start at one edge, no row is lit as if the pointer were on it and nothing overlaps or is cut.',
          action: 'Described three built-ins for one code, made the window 1280 by 900, opened orivon://settings/integrations and scrolled the sidebar list to its end, which leaves the Integrations line part of the way down the list with the few lines that follow it under it.'
        })
        await page.evaluate(() => { document.querySelector('.content')?.scrollTo(0, document.querySelector('.content')?.scrollHeight ?? 0) })
        await state(check, app, `integrations-icons-end-${scheme}`, {
          expected: 'orivon://settings/integrations is open on its index in a 1280 by 900 window, scrolled to its foot. The Settings sidebar is as in the state before: its one line "Integrations" highlighted, with the network glyph and a small orange dot at its right end. The first list ends with the rows from Loading (a numbered list) down to Libraries (four books on a shelf), among them Extensions (a puzzle piece, not the network glyph of the sidebar line) and Address lists (a book with a person), each with its outline glyph, its label, its count where it has one and a thin chevron pointing right at the right end. Below that list a second, separate bordered list holds one row, Health, with a pulse line glyph, an orange dot after its name and a chevron. All glyphs have one size, one stroke weight and the dim ink colour of the page, readable on this theme. The rows are all of one height, no row is lit as if the pointer were on it and nothing overlaps or is cut.',
          action: 'Scrolled the index of orivon://settings/integrations to its foot.'
        })
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)

  it(`orivon://settings/integrations keeps the icons readable where the sidebar is a strip and the index is one column (${scheme})`, async () => {
    const { app, chrome } = await launchShell({ scheme })
    try {
      await runPhase('visual state of the icons of the Integrations index in a narrow window', async (check) => {
        await describeBuiltIns(app, ALL_BUILT_INS)
        const page = await openIntegrations(app, chrome)
        await prepareWindow(app, { width: 700, height: 600 })
        await redraw(page)
        checkGlyphs(check, await laidOutGlyphs(page), await sectionShape(page))
        await page.mouse.move(690, 8)
        await state(check, app, `integrations-icons-narrow-${scheme}`, {
          expected: 'At 700 by 600 the Settings sidebar is one strip along the top of the page, scrolled sideways so that its one line "Integrations" (a network glyph, highlighted, with a small orange dot at its right end) is in view with the lines "Passwords" and "Web3sites" before it and "Web3" and "Performance" after it: each line is a small outline glyph and its label, in one row, none stacked on another, none cut by the strip except at the strip edges. The content below the strip shows the heading "Integrations" with its grey line, the button "Add from a site..." under them at the left, and one bordered list in one column, full width, whose first rows are in view and the next one cut by the window foot: Network nodes (count 12), Name resolution (2), Loading (no count) and Scores (1), each with a small outline glyph, its label, its count where it has one and a thin chevron pointing right at the right end. Every glyph has one size and the dim ink colour of the page. No row is lit as if the pointer were on it, and no link bubble shows at the foot.',
          action: 'Opened orivon://settings/integrations, shrank the window to 700 by 600, where the sidebar becomes a strip, drew the page again and moved the pointer to the top right corner.'
        })
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)
}
