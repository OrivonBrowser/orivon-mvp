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
          expected: 'orivon://settings/integrations is open on its index in a 1280 by 800 window; the window, its tab strip and the address "orivon://settings/integrations" stay as they are. In the Settings sidebar, whose list is scrolled to its end under the search box, the one line "Integrations" (a network glyph) is highlighted with a small orange dot at its right end, with the small heading "PRIVACY AND OWNING" above it and "Web3sites" below it, and no line is nested under it. The pane is headed "PLAY WITH OWNERSHIP" in tall condensed capitals in the dark ink colour, with the grey line "What your browser uses for each job. Sites ask for these; you choose who answers." under it (it may wrap onto two lines) and the button "Add from a site..." under that at the left; a search box with a magnifying glass and the placeholder "Search integrations" stands at the right of the title, level with its top. No link "Integrations" stands over it. Below, the small condensed heading "PACKAGES" with "20 packages" at its right end, then a row of capsule cards cut by the right edge: Orivon Wallet (a purple field with the Orivon mark at the top right, "18 INTEGRATIONS" in a dark pill at the top left, its name in white over a dark fade, its integrations as pairs of a small type glyph, a short dash and the small mark of that row under the name, on two lines separated by thin bars (a key with the Orivon mark, two coins with the Orivon mark, two coins with Ethereum\'s mark and two coins with Bitcoin\'s on the first line; two coins with Nostr\'s mark, a book with a person with Ethereum\'s mark and "+5" on the second), a green "Open GUI" button, an outline "Info" button and "From wallet.orivon.eth" at the right), Nym (a dark teal field with its green mark, "1 INTEGRATION", one pair under the name, "Info" alone and "Built in" at the right) and the start of THORChain (a bright cyan and white field with a small dark red corner at its top left, "2 INTEGRATIONS", two pairs under the name, "Info" and "From thorcha..." cut by the right edge, no "Open GUI"). A round arrow pointing right overlaps the right end of the row and none points left; a thin progress line under the cards has its blue thumb at the left. Under it, centred on one line, the blue link "See all packages" with a chevron and, a little to its right, the smaller grey link "Find more in Orivon Store" with no chevron, then the heading "INTEGRATION TYPES" with "18 types" at its right end and the tops of the first two tiles cut by the window foot. No card is lifted as if the pointer were on it, and nothing overlaps or is cut except by the window foot.',
          action: 'Described three built-ins for one code, started with an installed integration for it that Orivon then turned off, opened orivon://settings/integrations and scrolled the Settings sidebar\'s list to its end.'
        })
        await page.evaluate(() => { document.querySelector('.content')?.scrollTo(0, document.querySelector('.content')?.scrollHeight ?? 0) })
        await state(check, app, `integrations-index-end-${scheme}`, {
          expected: 'The same index scrolled to its foot, with the Settings sidebar as before. The last tiles of the types fill the page in two columns: Accounts (2), Crypto (4), Address lists (10), Extensions (0), Libraries (no count) and Unpacked (a folder glyph, no count while its switch is off), above them the marks of the Payments and Standards tiles whose heads are scrolled out (Orivon\'s mark with "Wallet", then THORChain, Boltz and Uniswap for Payments, and Orivon\'s mark with the name "Compone..." cut short for Standards). Each tile has a glyph in a small square at the left, its label in condensed capitals, a count in a small round badge where it has one and a thin chevron pointing right at the right end, and, under a dashed line, the marks of the packages that provide its type, each with a short name in small type below (Orivon\'s mark with "Wallet" for Accounts, Crypto and Address lists, and SQLite\'s blue feather mark with "SQLite" for Libraries; Extensions and Unpacked have neither the dashed line nor marks). Below them, after a gap, the wide tile Health has a pulse line glyph, "HEALTH", an orange dot with the words "Needs attention" in dark orange and a chevron at the right end. A thin corner mark stands at the top left and the bottom right of each tile, in the line colour. No tile is lit as if the pointer were on it and nothing overlaps or is cut.',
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
          expected: 'orivon://settings/integrations at 700 by 800: the window, its tab strip and a toolbar whose address is cut short stay as they are. Settings\' sidebar is a strip along the top: the heading "Settings", the search box and one row of section lines scrolled sideways so that the line "Integrations" (a network glyph, highlighted, with a small orange dot at its right end) is in view with "Behavior" and "Downloads" before it and "Web3sites" and "Tunnels" after it. Under a thin line the page is one column: the title "PLAY WITH OWNERSHIP" in condensed capitals, its grey line on one line, the button "Add from a site..." under them at the left, the search box "Search integrations" under the button, the heading "PACKAGES" with "20 packages" at its right end, and the first two cards side by side, Orivon Wallet whole (a purple field with the round Orivon mark at its top right, a dark "18 INTEGRATIONS" pill, under its name the same pairs of a glyph and a mark as at 1280 by 800, on two lines ending in "+5", a green "Open GUI" button, an "Info" button and "From wallet.orivon.eth" whole) and Nym (a teal field) cut by the right edge, a round arrow pointing right over the right end of the row and the progress line under them; the page is cut by the window foot. No card is lifted as if the pointer were on it, nothing but the shelf scrolls sideways and no link bubble shows at the foot.',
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
          expected: 'orivon://settings/integrations/type/tunnel is open on the Tunnel place in a 1280 by 800 window; the address reads so and the Back arrow of the toolbar is active, since the place was reached from the index. In the Settings sidebar, whose list is scrolled to its end under the search box, the one line "Integrations" is highlighted with a small orange dot at its right end and no line is nested under it. The pane starts with the way back, a small link "Integrations" in the accent colour with a chevron pointing left before it and the words "/ Tunnel" after it, then the title "Tunnel" in large condensed capitals with a round count and a glyph in a small tile and, at the far right of that line, the button "Add from a site...", then the grey line "A tunnel carries a site once you send the site through it, with the tunnel button in the address bar, which lists them in this order. One that is switched off is offered nowhere. The tunnel for the whole browser is chosen under Browser-wide in that button, or in Settings > Tunnels.", the small grey heading "The whole browser" and two row cards, one under another,: "Nym mixnet" (a green tile with the letter N, "nym.orivon.eth" under the name, "Working" with a green dot, a switch that is on and a round "more" button) and "Your own SOCKS5 address" (the Orivon mark, "Built in", "Working" with a green dot, a switch that is on and the "more" button). Each card starts with a grip and its place, 1 and 2. No card has a "Default" chip or a "Make default" button. No row of the index is drawn, no row is lit as if the pointer were on it and nothing overlaps or is cut. Over the list of rows stands a slim framed box labelled "PATH" that reads what happens to a request: the chip "You open any site", an arrow and an amber chip with a cross, "no tunnel until you send a site through one", since nothing is sent through a tunnel; on the other lists chips are joined by arrows, and each row is a raised card with its grey "Web?" mark right after the name.',
          action: 'Opened orivon://settings/integrations, pressed the Tunnel row of its index and scrolled the Settings sidebar\'s list to its end.'
        })
        await prepareWindow(app, NARROW)
        await redraw(page)
        check('the line for Integrations stands whole in the strip and the link back is still over the title', await waitFor(async () => await lineInView(page) && await backLink(page).isVisible()))
        await page.evaluate(() => { window.scrollTo(0, 0); document.querySelector('.content')?.scrollTo(0, 0) })
        await page.mouse.move(690, 8)
        await state(check, app, `integrations-index-place-narrow-${scheme}`, {
          expected: 'orivon://settings/integrations/type/tunnel at 700 by 800: the window, its tab strip and a toolbar whose address is cut short stay as they are. Settings\' sidebar is a strip along the top with the line "Integrations" (highlighted, with a small orange dot at its right end) in view among the section lines. Under a thin line the page is one column: the way back, the small link "Integrations" in the accent colour with a chevron pointing left before it and "/ Tunnel" after it, the title "Tunnel" in large condensed capitals with a round count and a glyph in a small tile and the button "Add from a site..." beside them on the same line, its grey line under them on five lines, the small grey heading "The whole browser" and two row cards, one under another,, each with its tile, its name over its source ("nym.orivon.eth" for the first, "Built in" for the second) and its grip before it, its controls on the first line (a switch that is on and a round "more" button) and its status on a line of its own under the name ("Working" with a green dot). No card has a "Default" chip or a "Make default" button. No row is lit as if the pointer were on it and nothing overlaps or is cut. Over the list of rows stands a slim framed box labelled "PATH" that reads what happens to a request: the chip "You open any site", an arrow and an amber chip with a cross, "no tunnel until you send a site through one"; each row is a raised card with its grey "Web?" mark right after the name.',
          action: 'Made the window 700 by 800 with the Tunnel place of orivon://settings/integrations open, and scrolled it to its top.'
        }, NARROW)
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)
}
