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

/** The rows of the index: Nodes to Unpacked, then Health. */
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
          expected: 'orivon://settings/integrations is open on its index in a 1280 by 900 window. In the Settings sidebar the one line "Integrations" is highlighted, with a small network glyph (three squares joined by a bar) before its name and a small orange dot at its right end, and no line is nested under it. The content is headed "PLAY WITH OWNERSHIP" with a search box at the right of the title and the button "Add from a site..." under its grey line; below are the "PACKAGES" shelf with its count "19 packages" at the right (Orivon Wallet with "18 INTEGRATIONS", Nym and the start of THORChain), the links "See all packages" and, smaller and grey beside it, "Find more in Orivon Store", and the heading "INTEGRATION TYPES" with its first two tiles in two columns: Nodes (the same network glyph as the sidebar line in a small square, count 13) with the marks of THORChain, Boltz, Nodes, Helios and IPFS and a "+2 more" chip under a dashed line, and Name resolution (an at sign, count 3) with the ENS mark and, beside it, the orange square mark of a second resolver; the next tiles are cut by the window foot. Orivon Wallet\'s card has a purple field with the round Orivon mark in a rounded tile at its top right, its name in white, and under the name its integrations as pairs of a type glyph and the mark of that row, over two lines separated by thin bars: a key with the Orivon mark, two coins with the Orivon mark, two coins with the Ethereum mark and two coins with the Bitcoin mark on the first line, then two coins with Nostr\'s mark (a white and blue handshake on black), a book with a person with the Ethereum mark and "+5" on the second; in the card\'s light foot strip stand a green "Open GUI" button, an outline "Info" button and "From wallet.orivon.eth". All glyphs have one size, one stroke weight and the accent ink colour of the tile, readable on this theme. No tile is lit as if the pointer were on it and nothing overlaps or is cut.',
          action: 'Described three built-ins for one code, made the window 1280 by 900, opened orivon://settings/integrations and scrolled the sidebar list to its end, which leaves the Integrations line part of the way down the list with the few lines that follow it under it.'
        })
        await page.evaluate(() => { document.querySelector('.content')?.scrollTo(0, document.querySelector('.content')?.scrollHeight ?? 0) })
        await state(check, app, `integrations-icons-end-${scheme}`, {
          expected: 'orivon://settings/integrations is open on its index in a 1280 by 900 window, scrolled to its foot. The Settings sidebar is as in the state before: its one line "Integrations" highlighted, with the network glyph and a small orange dot at its right end. The last tiles of the types stand in two columns: Payments (a card), Standards (a badge with a tick), Accounts (a key), Crypto (two coins), Address lists (a book with a person), Extensions (a puzzle piece, not the network glyph of the sidebar line, with the count 0), Libraries (four books on a shelf) and Unpacked (an outline folder, with no count), each with its glyph in a small square, its label in condensed capitals, its count where it has one, a chevron at the right end and, under a dashed line on every tile but Extensions and Unpacked, the marks of the packages that provide it, each with its short name in small type below (the round Orivon mark for the wallet package under Payments, Accounts, Crypto and Address lists and for the components package under Standards, with THORChain\'s, Boltz\'s and Uniswap\'s marks beside it under Payments, and SQLite\'s under Libraries). Below them, after a gap, the wide tile Health has a pulse line glyph, an orange dot with the words "Needs attention" and a chevron. All glyphs have one size, one stroke weight and the accent ink colour of the tile, readable on this theme. No tile is lit as if the pointer were on it and nothing overlaps or is cut.',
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
          expected: 'At 700 by 600 the Settings sidebar is one strip along the top of the page, scrolled sideways so that its one line "Integrations" (a network glyph, highlighted, with a small orange dot at its right end) is in view with the lines "Behavior" and "Downloads" before it (the end of a cut line at the strip\'s left edge) and "Web3sites" and "Tunnels" after it: each line is a small outline glyph and its label, in one row, none stacked on another, none cut by the strip except at the strip edges. The content below the strip shows the title "PLAY WITH OWNERSHIP", its grey line, the button "Add from a site...", the search box "Search integrations" and the heading "PACKAGES" with its grey count "19 packages" and the tops of the first two cards (Orivon Wallet with its round Orivon mark, SQLite with its blue mark) cut by the window foot. No card is lifted as if the pointer were on it, and no link bubble shows at the foot.',
          action: 'Opened orivon://settings/integrations, shrank the window to 700 by 600, where the sidebar becomes a strip, drew the page again and moved the pointer to the top right corner.'
        })
        await page.evaluate(() => { document.querySelector('.pwo-types')?.scrollIntoView({ block: 'start' }) })
        await page.mouse.move(690, 8)
        await state(check, app, `integrations-icons-narrow-tiles-${scheme}`, {
          expected: 'The same page at 700 by 600, scrolled so that the heading "INTEGRATION TYPES" with "18 types" at its right end is at the top of the page, the Settings strip scrolled out above it. The types are one column of full-width tiles: Nodes (a network glyph in a small square, a count in a round badge, a chevron at the right end, and under a dashed line the marks of THORChain, Boltz, Nodes, Helios and IPFS and a "+2 more" chip, each with a short name in small type below), then Name resolution (an at sign, a count of 3, the ENS mark and the orange square mark of a second resolver) and Loading (a list glyph, no count, and five marks: the round Orivon mark, IPFS, Swarm, Ethereum and a second round Orivon mark, each with a short name below), the top of the next tile cut by the window foot. Every glyph has one size and the accent ink colour of its tile. No tile is lit as if the pointer were on it, and nothing but the tile\'s own marks overflows or is cut.',
          action: 'Scrolled the narrow page of orivon://settings/integrations to the heading of its types.'
        })
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)
}
