// Visual QA of the Search page of the Integrations section of Settings (orivon://settings/integrations/type/search): the switch that says
// which mode the address bar searches in, the Web3 and the Web2 panels with their engines as radios, the person's own address, and the PATH
// strip over them, in light and in dark, at the usual width and at a narrow one where the panels stand one over the other. Audited,
// compared with a machine-local pixel baseline and written to qa-artifacts/latest/states/ for a reader (npm run qa:report lists them).
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { runPhase } from '../support/e2e-helpers.js'
import { pathWords } from '../integrations/link-scheme-support.js'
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

interface Card { readonly name: string, readonly small: string, readonly chosen: boolean, readonly own: boolean }
interface Panel { readonly title: string, readonly status: string, readonly sub: string, readonly cards: readonly Card[] }

/** The two panels of the Search page as they are drawn, left to right and top to bottom: the engines the build lists and the person's own address are whatever the page holds, so a reader's description of the picture is written from them. */
async function panelsOf (page: Page): Promise<Panel[]> {
  return await page.locator('.engine-panel').evaluateAll((panels) => panels.map((panel) => ({
    title: panel.querySelector('h3')?.textContent ?? '',
    status: panel.querySelector('.engine-panel-status')?.textContent ?? '',
    sub: panel.querySelector('.engine-panel-sub')?.textContent ?? '',
    cards: [...panel.querySelectorAll('.engine-opt')].map((card) => ({
      name: card.querySelector('.row-name')?.textContent ?? '',
      small: card.querySelector('.engine-small')?.textContent ?? '',
      chosen: card.querySelector<HTMLInputElement>('.engine-radio')?.checked ?? false,
      own: card.classList.contains('custom')
    }))
  })))
}

/** One card as a reader sees it: the radio, the mark, the host or address in small grey words, and the "more" button an engine has. */
function cardWords (card: Card): string {
  if (card.own) return `"${card.name}" with a link glyph${card.chosen ? ', a checked radio and the "Default" chip' : ''} and "${card.small}"`
  return `"${card.name}" (${card.chosen ? 'a checked radio, a "Default" chip' : 'an unchecked round radio'}, the engine\'s own mark, a grey "Web?" mark, "${card.small}" in small grey words and a "more" button)`
}

const cardsWords = (panel: Panel): string => panel.cards.map(cardWords).join(', ')
const chipsWords = (words: readonly string[]): string => words.map((word) => `"${word}"`).join(', ')
const engineCount = (panels: readonly Panel[]): number => panels.reduce((sum, panel) => sum + panel.cards.filter((card) => !card.own).length, 0)

/** The two panels, which the first check of each state requires to hold at least one engine each: an empty panel would describe nothing. */
function panelsHoldEngines (panels: readonly Panel[]): boolean {
  return panels.length === 2 && panels.every((panel) => panel.cards.length > 0)
}

async function state (check: Check, app: ElectronApplication, name: string, spec: StateSpec): Promise<void> {
  checkState(check, await captureState(app, name, spec))
}

/** A profile that searches the Web2, with the person's own address the engine. */
const ownAddress = async (dir: string): Promise<void> => {
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, 'settings.json'), JSON.stringify({ version: 1, values: { 'search.mode': 'web2', 'search.engine': 'custom', 'search.customUrl': 'https://search.example/?q=%s' } }))
}

for (const scheme of SCHEMES) {
  it(`orivon://settings/integrations draws the Search page with the Web3 in use, its default engine chosen and the Web2's default chosen apart (${scheme})`, async () => {
    const { app, chrome } = await launchShell({ scheme })
    try {
      await runPhase('visual state of the Search page of the Integrations section', async (check) => {
        await prepareWindow(app, TALL)
        const page = await openIntegrations(app, chrome, SEARCH)
        await page.locator('.search-page').waitFor()
        check('the Web3 panel is the one in use', (await page.locator('.engine-panel.used h3').textContent()) === 'Web3 search')
        await scrollSidebarTo(page)
        await page.mouse.move(1230, 420)
        const panels = await panelsOf(page)
        check('each panel lists engines', panelsHoldEngines(panels), JSON.stringify(panels))
        const [web3, web2] = panels as [Panel, Panel]
        const path = await pathWords(page)
        await state(check, app, `integrations-search-${scheme}`, {
          expected: 'orivon://settings/integrations/type/search is open in a 1280 by 1100 window, on a new profile. In the Settings sidebar the one line "Integrations" is highlighted with a small orange dot at its right end and no line is nested under it. The pane starts with the way back, a small link "Integrations" with a chevron before it and "/ Search" after it, then the title "SEARCH" in large condensed capitals with a round count "' + String(engineCount(panels)) + '" and a magnifier in a small tile and, at the far right of that line, the button "Add from a site...", then the sentence "What you type in the address bar that is not an address is searched on the Web3 (sites with Web3 names) or on the Web2 (ordinary search engines). Each has its own engine.". Under it stands a slim framed box labelled "PATH" with chips joined by arrows, the first a magnifier and the typed word in a monospace face, the second lit, the last a green outlined chip with an address in a monospace face: ' + chipsWords(path) + '. Under the box, "ADDRESS BAR SEARCHES" in small capitals is followed by a pill-shaped switch with two options, "Web3" filled in the accent colour with white words and "Web2" plain, and, at its right, the sentence "You can also switch with the Web3 or Web2 button in the address bar while you type.". Two framed panels stand side by side with the same top edge, each with small corner brackets: at the left "' + web3.title.toUpperCase() + '" in condensed capitals with a glyph in a tile, the pill "' + web3.status + '" in the accent colour, the line "' + web3.sub + '" and ' + String(web3.cards.length) + ' raised card(s): ' + cardsWords(web3) + '; this panel has an accent border and a soft glow. At the right "' + web2.title.toUpperCase() + '" with the pill "' + web2.status + '" in grey, the line "' + web2.sub + '" and ' + String(web2.cards.length) + ' raised cards one under another: ' + cardsWords(web2) + ' (the last words may wrap and run under the window\'s foot). This panel has a plain border and no glow. Nothing overlaps and nothing is cut except by the window edge.',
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
        const panels = await panelsOf(page)
        check('each panel lists engines, the Web2 one ending with the person\'s own address, chosen', panelsHoldEngines(panels) && panels[1]?.cards.at(-1)?.own === true && panels[1].cards.at(-1)?.chosen === true, JSON.stringify(panels))
        const [web3, web2] = panels as [Panel, Panel]
        const path = await pathWords(page)
        await state(check, app, `integrations-search-web2-${scheme}`, {
          expected: 'orivon://settings/integrations/type/search is open in a 1280 by 1100 window on a profile that searches the Web2 at the person\'s own address https://search.example/?q=%s, scrolled to the foot of the page. The sidebar is as in the first state. The PATH box (partly scrolled out at the top) reads ' + chipsWords(path) + ' (the chip of the person\'s own address carries a link glyph, the last is outlined in green). The switch has "Web2" filled and "Web3" plain. Now the right panel is the one in use: "WEB2 SEARCH" has the "Used now" pill, the accent border and the glow, with ' + String(web2.cards.length - 1) + ' engines as unchecked cards (' + web2.cards.filter((card) => !card.own).map((card) => card.name).join(', ') + ') and, last, the card "Your search address" with a checked radio, the "Default" chip, an accent border, and under its words, inside the same card, the line "It must start with https:// and have %s where your words go." over a field holding "https://search.example/?q=%s" in a monospace face, with no red words under the field. The left panel "' + web3.title.toUpperCase() + '" carries the pill "' + web3.status + '" in grey, no glow, and its ' + String(web3.cards.length) + ' card(s) still show their choice (' + cardsWords(web3) + '), because each mode keeps its own choice. Under the panels, the words "Each mode keeps its own default, so switching between Web3 and Web2 never changes the engine of the other.". Nothing overlaps and nothing is cut except by the window edge.',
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
        const panels = await panelsOf(page)
        check('each panel lists engines', panelsHoldEngines(panels), JSON.stringify(panels))
        const [web3, web2] = panels as [Panel, Panel]
        const path = await pathWords(page)
        await state(check, app, `integrations-search-narrow-${scheme}`, {
          expected: 'At 700 by 800 the Settings sidebar is one strip along the top. orivon://settings/integrations/type/search is open on a new profile: the way back, the title "SEARCH" with its count and magnifier tile, "Add from a site..." at the right of that line, and the sentence under them over the full width. The PATH box has the chips ' + chipsWords(path.slice(0, -1)) + ' on its first line and the green address chip alone on the second. The label "ADDRESS BAR SEARCHES" and the switch ("Web3" filled) stand on one line, with the sentence "You can also switch with the Web3 or Web2 button in the address bar while you type." under them. The panels stand one over the other at the full width of the pane: "WEB3 SEARCH" first, with the "Used now" pill, its glow and its card(s) ' + cardsWords(web3) + ', and the top of the Web2 panel is below the window. Nothing overlaps, nothing scrolls sideways and nothing is cut except by the window edge.',
          action: 'Opened orivon://settings/integrations/type/search, shrank the window to 700 by 800 and moved the pointer to the top right corner.'
        })
        await page.locator('.engine-foot').evaluate((foot) => { foot.scrollIntoView({ block: 'end' }) })
        await page.mouse.move(690, 8)
        await state(check, app, `integrations-search-narrow-end-${scheme}`, {
          expected: 'The same narrow page scrolled to its foot. The "' + web2.title.toUpperCase() + '" panel stands at the full width with the grey pill "' + web2.status + '" at its right, no glow, the line "' + web2.sub + '" and ' + String(web2.cards.length) + ' cards one under another: ' + cardsWords(web2) + '. Under the panel the words "Each mode keeps its own default, so switching between Web3 and Web2 never changes the engine of the other." in grey. Nothing overlaps and nothing is cut except by the window edge.',
          action: 'Scrolled the narrow Search page to its foot.'
        })
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)
}
