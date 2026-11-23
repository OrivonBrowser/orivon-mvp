// Visual QA of the Search page of the Integrations section of Settings (orivon://settings/integrations/type/search): the switch that says
// which mode the address bar searches in, the Web3 and the Web2 panels with their engines as radios, the person's own address, and the PATH
// strip over them, in light and in dark, at the usual width and at a narrow one where the panels stand one over the other. Audited,
// compared with a machine-local pixel baseline and written to qa-artifacts/latest/states/ for a reader (npm run qa:report lists them).
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ElectronApplication } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { runPhase } from '../support/e2e-helpers.js'
import { openIntegrations, scrollSidebarTo } from '../support/integrations-page-support.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { captureState, checkState, prepareWindow, type Check, type StateSpec } from '../support/qa-visual.js'

const requested = (process.env['ORIVON_QA_SCHEMES'] ?? 'light,dark').split(',').map((s) => s.trim())
const SCHEMES = requested.filter((s): s is 'light' | 'dark' => s === 'light' || s === 'dark')
if (SCHEMES.length === 0 || SCHEMES.length !== requested.length) {
  throw new Error(`ORIVON_QA_SCHEMES must list "light" and/or "dark", comma-separated; got "${process.env['ORIVON_QA_SCHEMES'] ?? ''}"`)
}

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

/** Tall enough for the Web2 panel's nine choices to stand in the pane at once. */
const TALL = { width: 1280, height: 1100 }
const NARROW = { width: 700, height: 800 }
const SEARCH = '/type/search'

async function state (check: Check, app: ElectronApplication, name: string, spec: StateSpec): Promise<void> {
  checkState(check, await captureState(app, name, spec))
}

/** A profile that searches the Web2, with the person's own address the engine. */
const ownAddress = async (dir: string): Promise<void> => {
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, 'settings.json'), JSON.stringify({ version: 1, values: { 'search.mode': 'web2', 'search.engine': 'custom', 'search.customUrl': 'https://search.example/?q=%s' } }))
}

for (const scheme of SCHEMES) {
  it(`orivon://settings/integrations draws the Search page with the Web3 in use, its Explore engine chosen and the Web2's DuckDuckGo chosen apart (${scheme})`, async () => {
    const { app, chrome } = await launchShell({ scheme })
    try {
      await runPhase('visual state of the Search page of the Integrations section', async (check) => {
        await prepareWindow(app, TALL)
        const page = await openIntegrations(app, chrome, SEARCH)
        await page.locator('.search-page').waitFor()
        check('the Web3 panel is the one in use', (await page.locator('.engine-panel.used h3').textContent()) === 'Web3 search')
        await scrollSidebarTo(page)
        await page.mouse.move(1230, 420)
        await state(check, app, `integrations-search-${scheme}`, {
          expected: 'orivon://settings/integrations/type/search is open in a 1280 by 1100 window, on a new profile. In the Settings sidebar the one line "Integrations" is highlighted with a small orange dot at its right end and no line is nested under it. The pane starts with the way back, a small link "Integrations" with a chevron before it and "/ Search" after it, then the title "SEARCH" in large condensed capitals with a round count "9" and a magnifier in a small tile and, at the far right of that line, the button "Add from a site...", then the sentence "What you type in the address bar that is not an address is searched on the Web3 (sites on IPFS with ENS names) or on the Web2 (ordinary search engines). Each has its own engine.". Under it stands a slim framed box labelled "PATH" with chips joined by arrows: "You type uniswap" (a magnifier, the word uniswap in a monospace face), a lit chip "Web3", a chip "Explore" with its round mark, and a green outlined chip with the address "ipfs://explore.orivonstack.eth/#/search?q=uniswap" in a monospace face. Under the box, "ADDRESS BAR SEARCHES" in small capitals is followed by a pill-shaped switch with two options, "Web3" filled in the accent colour with white words and "Web2" plain, and, at its right, the sentence "You can also switch with the Web3 or Web2 button in the address bar while you type.". Two framed panels stand side by side with the same top edge, each with small corner brackets: at the left "WEB3 SEARCH" in condensed capitals with a glyph in a tile, the pill "Used now" in the accent colour, the line "Sites on IPFS with ENS names." and one raised card, "Explore" with its round mark and a grey "Web?" mark after the name, "Searches ipfs://explore.orivonstack.eth" in small grey words (wrapped onto two lines), a checked radio at its left, a "Default" chip and a round "more" button; this panel has an accent border and a soft glow. At the right "WEB2 SEARCH" with the pill "Used when you switch to Web2" in grey, the line "Ordinary search engines." and nine raised cards one under another: DuckDuckGo (checked radio, a "Default" chip, "duckduckgo.com"), Startpage, Brave Search, Ecosia, Qwant, Mojeek, Bing and Google (each an unchecked round radio, the service\'s own mark, a grey "Web?" mark, its host in small grey words and a "more" button) and "Your search address" with a link glyph and "Your own https address, with %s where your words go" (the last words may wrap and run under the window\'s foot). This panel has a plain border and no glow. Nothing overlaps and nothing is cut except by the window edge.',
          action: 'Made the window 1280 by 1100, opened orivon://settings/integrations/type/search on a new profile and scrolled the sidebar list to its end.'
        })
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)

  it(`orivon://settings/integrations draws the Search page with the Web2 in use and the person's own address chosen, its field under it (${scheme})`, async () => {
    const { app, chrome } = await launchShell({ scheme, seedProfile: ownAddress })
    try {
      await runPhase('visual state of the Search page with the person\'s own address', async (check) => {
        await prepareWindow(app, TALL)
        const page = await openIntegrations(app, chrome, SEARCH)
        await page.locator('.engine-custom-input').waitFor()
        check('the Web2 panel is the one in use', (await page.locator('.engine-panel.used h3').textContent()) === 'Web2 search')
        await scrollSidebarTo(page)
        await page.evaluate(() => { document.querySelector('.content')?.scrollTo(0, document.querySelector('.content')?.scrollHeight ?? 0) })
        await page.mouse.move(1230, 420)
        await state(check, app, `integrations-search-web2-${scheme}`, {
          expected: 'orivon://settings/integrations/type/search is open in a 1280 by 1100 window on a profile that searches the Web2 at the person\'s own address https://search.example/?q=%s, scrolled to the foot of the page. The sidebar is as in the first state. The PATH box (partly scrolled out at the top) reads "You type uniswap", a lit chip "Web2", a chip "Your search address" with a link glyph and a green outlined chip "https://search.example/?q=uniswap". The switch has "Web2" filled and "Web3" plain. Now the right panel is the one in use: "WEB2 SEARCH" has the "Used now" pill, the accent border and the glow, with eight engines as unchecked cards (DuckDuckGo to Google) and, last, the card "Your search address" with a checked radio, the "Default" chip, an accent border, and under its words, inside the same card, the line "It must start with https:// and have %s where your words go." over a field holding "https://search.example/?q=%s" in a monospace face, with no red words under the field. The left panel "WEB3 SEARCH" carries the pill "Used when you switch to Web3" in grey, no glow, and its one card "Explore" still shows its checked radio and "Default", because each mode keeps its own choice. Under the panels, the words "Each mode keeps its own default, so switching between Web3 and Web2 never changes the engine of the other.". Nothing overlaps and nothing is cut except by the window edge.',
          action: 'Made the window 1280 by 1100 and opened orivon://settings/integrations/type/search on a profile that searches the Web2 at its own address.'
        })
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)

  it(`orivon://settings/integrations stands the two panels of the Search page one over the other in a narrow window (${scheme})`, async () => {
    const { app, chrome } = await launchShell({ scheme })
    try {
      await runPhase('visual state of the Search page in a narrow window', async (check) => {
        const page = await openIntegrations(app, chrome, SEARCH)
        await prepareWindow(app, NARROW)
        await page.locator('.search-page').waitFor()
        await page.mouse.move(690, 8)
        await state(check, app, `integrations-search-narrow-${scheme}`, {
          expected: 'At 700 by 800 the Settings sidebar is one strip along the top. orivon://settings/integrations/type/search is open on a new profile: the way back, the title "SEARCH" with its count and magnifier tile, "Add from a site..." at the right of that line, and the sentence under them over the full width. The PATH box has the chips "You type uniswap", "Web3" and "Explore" on its first line and the green address chip alone on the second. The label "ADDRESS BAR SEARCHES" and the switch ("Web3" filled) stand on one line, with the sentence "You can also switch with the Web3 or Web2 button in the address bar while you type." under them. The panels stand one over the other at the full width of the pane: "WEB3 SEARCH" first, with the "Used now" pill, its glow and its card "Explore" ("Searches ipfs://explore.orivonstack.eth" on one line, "Default", a "more" button), and the top of the Web2 panel is below the window. Nothing overlaps, nothing scrolls sideways and nothing is cut except by the window edge.',
          action: 'Opened orivon://settings/integrations/type/search, shrank the window to 700 by 800 and moved the pointer to the top right corner.'
        })
        await page.locator('.engine-foot').evaluate((foot) => { foot.scrollIntoView({ block: 'end' }) })
        await page.mouse.move(690, 8)
        await state(check, app, `integrations-search-narrow-end-${scheme}`, {
          expected: 'The same narrow page scrolled to its foot. The "WEB2 SEARCH" panel stands at the full width with the grey pill "Used when you switch to Web2" at its right, no glow, the line "Ordinary search engines." and nine cards one under another: DuckDuckGo with a checked radio, a "Default" chip and a "more" button, then Startpage, Brave Search, Ecosia, Qwant, Mojeek, Bing and Google with unchecked radios and "more" buttons, and "Your search address" with its link glyph and the words "Your own https address, with %s where your words go" on one line. Under the panel the words "Each mode keeps its own default, so switching between Web3 and Web2 never changes the engine of the other." in grey. Nothing overlaps and nothing is cut except by the window edge.',
          action: 'Scrolled the narrow Search page to its foot.'
        })
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)
}
