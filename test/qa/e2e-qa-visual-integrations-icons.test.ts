// Visual QA of the icons of the Integrations section of Settings: the section's own mark in Settings' sidebar (the network
// glyph, not the puzzle of Extensions) and one glyph for each type nested under it, in light and in dark, at the usual width and
// at a narrow one where Settings' sidebar becomes a strip. Audited, compared with a machine-local pixel baseline and written to
// qa-artifacts/latest/states/ for a reader (npm run qa:report lists them).
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { runPhase } from '../support/e2e-helpers.js'
import { ALL_BUILT_INS, describeBuiltIns, openIntegrations, scrollSidebarTo } from '../support/integrations-page-support.js'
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

/** The lines nested under Integrations: Network nodes to Libraries, then Health. */
const LINES = 17

/** Tall enough for the section's line and all seventeen nested lines to stand in the sidebar at once. */
const TALL = { width: 1280, height: 900 }

async function state (check: Check, app: ElectronApplication, name: string, spec: StateSpec): Promise<void> {
  checkState(check, await captureState(app, name, spec))
}

interface Glyph { id: string, tag: string, width: number, height: number, shape: string }

/** What each nested line draws before its label, as the page lays it out. */
const nestedGlyphs = async (page: Page): Promise<Glyph[]> => await page.locator('.nav-sub').evaluateAll((links) => links.map((link) => {
  const first = link.firstElementChild
  const box = first?.getBoundingClientRect()
  return { id: link.getAttribute('data-nav') ?? '', tag: first?.tagName.toLowerCase() ?? '', width: box?.width ?? 0, height: box?.height ?? 0, shape: first?.innerHTML ?? '' }
}))

/** The glyphs once each of them has a size: a sidebar that has just become a strip can measure every glyph 0 by 0 while the page lays itself out. */
async function laidOutGlyphs (page: Page): Promise<Glyph[]> {
  await waitFor(async () => (await nestedGlyphs(page)).every((glyph) => glyph.width > 0 && glyph.height > 0))
  return await nestedGlyphs(page)
}

const sectionShape = async (page: Page): Promise<string> => await page.locator('.nav-item.current > svg').first().evaluate((svg) => svg.innerHTML)

function checkGlyphs (check: Check, glyphs: readonly Glyph[], section: string): void {
  check(`${String(LINES)} lines are nested under Integrations`, glyphs.length === LINES, String(glyphs.length))
  check('each line draws an svg before its label, 16 by 16', glyphs.every((glyph) => glyph.tag === 'svg' && glyph.width === 16 && glyph.height === 16), JSON.stringify(glyphs.map((glyph) => [glyph.id, glyph.tag, glyph.width, glyph.height])))
  check('no two lines draw the same glyph', new Set(glyphs.map((glyph) => glyph.shape)).size === glyphs.length)
  check('the section itself does not wear the puzzle of Extensions', section !== glyphs.find((glyph) => glyph.id === 'integrations:extension')?.shape && section.length > 0)
}

for (const scheme of SCHEMES) {
  it(`orivon://settings/integrations gives each type nested in the sidebar an icon of its own, and the section a mark that is not the puzzle (${scheme})`, async () => {
    const { app, chrome } = await launchShell({ scheme })
    try {
      await runPhase('visual state of the icons of the Integrations sidebar', async (check) => {
        await describeBuiltIns(app, ALL_BUILT_INS)
        await prepareWindow(app, TALL)
        const page = await openIntegrations(app, chrome)
        checkGlyphs(check, await laidOutGlyphs(page), await sectionShape(page))
        await scrollSidebarTo(page, '.nav-item.current')
        await page.mouse.move(1230, 420)
        await state(check, app, `integrations-icons-${scheme}`, {
          expected: 'orivon://settings/integrations is open on "Network nodes". In the Settings sidebar the section "Integrations" is highlighted, with a small network glyph (three squares joined by a bar) before its name, and under it, indented, one line for each type, each with a small outline glyph before its label and, at the right end, a small count except for Loading, Libraries and Health: Network nodes (the same network glyph, highlighted as the selected line), Name resolution (an at sign), Loading (a numbered list), Scores (a shield with a tick), Tunnel (an arch), Catalogue (an open book), Search (a magnifying glass), Dashboard (four panels), Link schemes (a chain link), Payments (a card), Standards (a badge with a tick), Accounts (a round-headed key), Crypto (two coins), Address lists (a book with a person), Extensions (a puzzle piece), Libraries (four books on a shelf) and Health (a pulse line), with no separator line before Health. All glyphs have one size, one stroke weight and the colour of their label (the accent colour on the selected line), readable on this theme. Labels start at one edge and nothing overlaps or is cut. The content shows the title "Network nodes" with its rows.',
          action: 'Described three built-ins for one code, made the window 1280 by 900, opened orivon://settings/integrations and scrolled the sidebar list so that the Integrations section stands at its top.'
        })
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)

  it(`orivon://settings/integrations keeps the icons readable where the sidebar is a strip (${scheme})`, async () => {
    const { app, chrome } = await launchShell({ scheme })
    try {
      await runPhase('visual state of the icons of the Integrations sidebar in a narrow window', async (check) => {
        await describeBuiltIns(app, ALL_BUILT_INS)
        await prepareWindow(app, { width: 700, height: 600 })
        const page = await openIntegrations(app, chrome, '/type/payment')
        checkGlyphs(check, await laidOutGlyphs(page), await sectionShape(page))
        await page.mouse.move(350, 400)
        await state(check, app, `integrations-icons-narrow-${scheme}`, {
          expected: 'At 700 by 600 the Settings sidebar is one strip along the top of the page, scrolled sideways so that the selected line "Payments" (a card glyph, highlighted) is in view with the lines beside it: each line is a small outline glyph and its label, with a count after the label where it has one, in one row, none stacked on another, none cut by the strip except at the strip edges. Link schemes (a chain link) and Standards (a badge with a tick) stand next to it. Every glyph has one size and the colour of its label. The content below the strip shows the heading "Integrations" with its "Add from a site..." button, then the title "Payments" with its facilitators, the first of them, "Direct transfer (built in)", wearing a small grey "Web?" mark.',
          action: 'Shrank the window to 700 by 600, where the sidebar becomes a strip, and opened orivon://settings/integrations/type/payment.'
        })
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)
}
