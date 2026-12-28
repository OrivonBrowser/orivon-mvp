// Visual QA of the Web3 mark on the rows and the pages of Settings, Integrations: a list of integrations each wearing the mark a
// provider gave it (its restyled Web3 with the chip of the mark its evaluation names, Web2.5, Web2, Web? for one nobody judged,
// and the red "!" of a warning), and the page of one integration with the same mark beside its name. In light and in dark,
// audited, compared with a machine-local pixel baseline and written to qa-artifacts/latest/states/ for a reader (npm run
// qa:report lists them). The provider is a static server on loopback and publishes the `marks.json` of the provider fixture.
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.
import type { ElectronApplication } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { runPhase } from '../support/e2e-helpers.js'
import { describeBuiltIns, entryPath, FEEDS, namesUnder, openIntegrations } from '../support/integrations-page-support.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { captureState, checkState, prepareWindow, type Check, type StateSpec } from '../support/qa-visual.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { BUILT_INS, DESK_ID, FEEDS_PATH, marksOf, seedMarkedProfile, startProvider } from '../integrations/integration-marks-support.js'
import type { Closable } from '../integrations/integration-marks-support.js'
import { MARKS_FILE } from '../web3/score-provider-support.js'

const requested = (process.env['ORIVON_QA_SCHEMES'] ?? 'light,dark').split(',').map((s) => s.trim())
const SCHEMES = requested.filter((s): s is 'light' | 'dark' => s === 'light' || s === 'dark')
if (SCHEMES.length === 0 || SCHEMES.length !== requested.length) {
  throw new Error(`ORIVON_QA_SCHEMES must list "light" and/or "dark", comma-separated; got "${process.env['ORIVON_QA_SCHEMES'] ?? ''}"`)
}

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

async function state (check: Check, app: ElectronApplication, name: string, spec: StateSpec): Promise<void> {
  await prepareWindow(app)
  checkState(check, await captureState(app, name, spec))
}

const close = async (server: Closable): Promise<void> => { await new Promise<void>((resolve) => { server.close(() => { resolve() }) }) }

for (const scheme of SCHEMES) {
  it(`the rows and the pages of Integrations wear the mark each provider gave the integration (${scheme})`, async () => {
    const provider = await startProvider([], undefined, MARKS_FILE)
    const { app, chrome } = await launchShell({
      scheme,
      env: { ORIVON_DEV_ORIGINS: '1', ORIVON_TEST_SCORE_MARKS_DELAY_MS: '0' },
      seedProfile: seedMarkedProfile(provider.address)
    })
    try {
      await runPhase('visual states of the marks on the rows and the pages of Integrations', async (check) => {
        await describeBuiltIns(app, BUILT_INS)
        const page = await openIntegrations(app, chrome, FEEDS_PATH)
        const wearing = async (name: string): Promise<string> => (await marksOf(page, name)).map((mark) => mark.text).join('|')
        check('every row wears the mark its provider gave it', await waitFor(async () => (await wearing('Alpha feed')) === 'Web3|Audited' && (await wearing('Beta feed')) === 'Web2.5' && (await wearing('Gamma feed')) === 'Web2' && (await wearing('Quiet feed')) === 'Web?' && (await wearing('Price desk')) === 'Web2.5', 15_000))
        check('the provider\'s restyle is drawn on the Web3 mark', (await marksOf(page, 'Alpha feed'))[0]?.look === 'web3')
        check('the warning is the red mark on the installed integration', (await marksOf(page, 'Price desk'))[0]?.warned === true)
        const asked = ['Alpha feed', 'Beta feed', 'Gamma feed', 'Quiet feed', 'Price desk', 'Chainlink prices']
        const stepsOfPath = async (): Promise<string> => (await page.locator('.path-strip .path-step .path-word').allTextContents()).join()
        check('the providers stand in the order they are asked: the built-ins first, the installed node after them, the prices node the browser adds at its first start last', await waitFor(async () => (await namesUnder(page, FEEDS)).join() === asked.join(), 15_000), (await namesUnder(page, FEEDS)).join())
        check('the PATH walks the same order and a request for the code is answered by the first built-in', await waitFor(async () => await stepsOfPath() === ['BTC_PRICE_0_1', ...asked, 'Alpha feed'].join(), 15_000) && await page.locator('.path-strip').getAttribute('aria-label') === 'Path of a request: A site asks for BTC_PRICE_0_1, answered by Alpha feed.', await stepsOfPath())
        await page.mouse.move(1230, 420)
        await state(check, app, `integrations-marks-list-${scheme}`, {
          expected: 'orivon://settings/integrations/type/network-node?code=BTC_PRICE_0_1 is open under Settings: the window, its tab strip and the address stay as they are. In the Settings sidebar the one line "Integrations" (a network glyph) is highlighted with a small orange dot at its right end, and no line is nested under it. In the pane a small link "Integrations" with a chevron pointing left stands before "Nodes", then the title "NODES" in large capitals with its count pill and a glyph tile, a line of description and, at the right, the button "Add from a site...". Under them a framed box labelled "PATH" reads a request for BTC_PRICE_0_1 as chips joined by arrows: "Alpha feed" lit as the first, then "Beta feed", "Gamma feed", "Quiet feed", "Price desk" and "Chainlink prices", and last "answered by Alpha feed" in a green-outlined chip. Below the box two columns stand side by side. At the left a framed list of codes under the small grey heading "Price nodes": the line "Bitcoin price" is raised (an accent outline and a faint glow) with its code BTC_PRICE_0_1 in small monospace under the name and "Alpha feed" under the code, over the line "Ether price" with the blue Chainlink logo, ETH_PRICE_0_1 and "Chainlink prices"; then the heading "Network nodes" with three lines named "IPFS", the codes IPFS_0_1, IPFS_0_2 and IPFS_0_3, the last cut by the foot of the window, each with a teal cube mark, its code in small monospace and a chevron at the right, and the words "Nothing is on" under the code of the first two. At the right a framed panel: a glyph tile, the title "BITCOIN PRICE" and a boxed chip "BTC_PRICE_0_1", "What it serves" with its line, a dashed rule, "Providers, in the order they are asked" with "6 providers" at its right, then the providers as raised cards, three of them in the window. Each card has a grip, its number, a tile with its letter, its name with its mark right after it, "Built in" under it, a switch and three dots at the right and, on a line of its own under them, a green dot with "Working". "Alpha feed" wears a violet Web3 mark (a small filled triangle before the word, violet text on a faint violet plate) with a smaller blue chip "Audited" right beside it; "Beta feed" wears a yellow Web2.5 and "Gamma feed" an orange Web2. Further cards, below the window, are "Quiet feed" with a grey Web?, "Price desk" with a yellow Web2.5 followed by a round red "!", and "Chainlink prices", the prices node the browser adds at its first start, a row of its own under this code with a grip and the number 6. No mark touches a name or the switch, the marks are the same height in every card, the words on the plates are readable in this colour scheme, and no card is lit as if the pointer were on it.',
          action: 'Seeded four built-in network nodes and an installed one, served a provider that judges four of them and restyles Web3, and opened the list of network nodes.'
        })

        const alpha = await openIntegrations(app, chrome, entryPath('builtin:alpha-feed'))
        check('the page of the integration wears the same marks beside its name', await waitFor(async () => (await marksOf(alpha, null)).length === 2, 8_000))
        await alpha.mouse.move(1230, 420)
        await state(check, app, `integrations-marks-entry-${scheme}`, {
          expected: 'orivon://settings/integrations/entry/builtin:alpha-feed is open under Settings. At the top of the pane, on one line, the small link "Integrations" with a chevron pointing left at the left and, at the right, a bordered button "All integrations of this kind" with a small network glyph; under them the hero, a dark round-cornered panel in the card colour of its package fading to near black at its foot, with a round-cornered tile with the letter A at the left of the name "Alpha feed" in large condensed capital letters and, on the same line right after the name, the violet Web3 mark with its triangle and the blue "Audited" chip beside it on a small plate of the page\'s own colour, the size of the marks in a row. Under the name, in a row, small outlined pills "Built in", "Network node" and "BTC_PRICE_0_1". No pill says "Site\'s Web3 Score". Below, cards in two columns: at the left "What it does" and "What it provides" with a small tile glyph before each line, "Codes" and its code and "Integration not rated"; at the right "Health" with a green dot, "Working" in bold and a switch that is on, "Used by" with "No site uses it yet." and "Updates" with "Ships with Orivon"; the last card is cut by the window foot. Nothing overlaps or is cut at a side, the words on the plates are readable in this colour scheme, and no row is lit as if the pointer were on it.',
          action: 'Opened the page of the built-in node the provider judged Level 4 and marked Audited.'
        })

        const gamma = await openIntegrations(app, chrome, entryPath('builtin:gamma-feed'))
        check('the page of the integration a provider judged Level 1 wears the Web2 mark', await waitFor(async () => (await marksOf(gamma, null))[0]?.text === 'Web2', 8_000))
        await gamma.mouse.move(1230, 420)
        await state(check, app, `integrations-marks-entry-web2-${scheme}`, {
          expected: 'orivon://settings/integrations/entry/builtin:gamma-feed is open under Settings, built as the page of "Alpha feed" is. At the top of the pane, on one line, the small link "Integrations" with a chevron pointing left at the left and, at the right, a bordered button "All integrations of this kind" with a small network glyph; under them the hero, a dark round-cornered panel in the card colour of its package fading to near black at its foot, with a round-cornered tile with the letter G at the left of the name "Gamma feed" in large condensed capital letters and, on the same line right after the name, one orange Web2 mark (the default small round dot before the word, as the provider restyles only Web3 and gives this mark no triangle; orange text on a faint orange plate) with no chip beside it on a small plate of the page\'s own colour, the size of the marks in a row. Under the name, in a row, small outlined pills "Built in", "Network node" and "BTC_PRICE_0_1". Below, cards in two columns: at the left "What it does" and "What it provides" with a small tile glyph before each line, "Codes" and its code and "Integration not rated"; at the right "Health" with a green dot, "Working" in bold and a switch that is on, "Used by" with "No site uses it yet." and "Updates" with "Ships with Orivon"; the last card is cut by the window foot. Nothing overlaps or is cut at a side, the words on the plates are readable in this colour scheme, and no row is lit as if the pointer were on it.',
          action: 'Opened the page of the built-in node the provider judged Level 1.'
        })

        const quiet = await openIntegrations(app, chrome, entryPath('builtin:quiet-feed'))
        check('the page of the integration nobody judged wears the Web? mark', await waitFor(async () => (await marksOf(quiet, null))[0]?.text === 'Web?', 8_000))
        await quiet.mouse.move(1230, 420)
        await state(check, app, `integrations-marks-entry-unjudged-${scheme}`, {
          expected: 'orivon://settings/integrations/entry/builtin:quiet-feed is open under Settings, built as the page of "Alpha feed" is. At the top of the pane, on one line, the small link "Integrations" with a chevron pointing left at the left and, at the right, a bordered button "All integrations of this kind" with a small network glyph; under them the hero, a dark round-cornered panel in the card colour of its package fading to near black at its foot, with a round-cornered tile with the letter Q at the left of the name "Quiet feed" in large condensed capital letters and, on the same line right after the name, one grey Web? mark with no chip and no "!" beside it on a small plate of the page\'s own colour, the size of the marks in a row. Under the name, in a row, small outlined pills "Built in", "Network node" and "BTC_PRICE_0_1". Below, cards in two columns: at the left "What it does" and "What it provides" with a small tile glyph before each line, "Codes" and its code and "Integration not rated"; at the right "Health" with a green dot, "Working" in bold and a switch that is on, "Used by" with "No site uses it yet." and "Updates" with "Ships with Orivon"; the last card is cut by the window foot. Nothing overlaps or is cut at a side, the words on the plates are readable in this colour scheme, and no row is lit as if the pointer were on it.',
          action: 'Opened the page of the built-in node no provider judged.'
        })

        const desk = await openIntegrations(app, chrome, entryPath(DESK_ID))
        check('the page of the installed integration wears its mark and the red mark', await waitFor(async () => (await marksOf(desk, null))[0]?.warned === true, 8_000))
        await desk.mouse.move(1230, 420)
        await state(check, app, `integrations-marks-entry-warned-${scheme}`, {
          expected: 'orivon://settings/integrations is open under Settings on the page of "Price desk", the installed network node. At the top of the pane, on one line, the small link "Integrations" with a chevron pointing left at the left and, at the right, a bordered button "All integrations of this kind" with a small network glyph; under them the hero, a dark round-cornered panel in the card colour of its package fading to near black at its foot, with a round-cornered tile with the letter P at the left of the name "Price desk" in large condensed capital letters and, on the same line right after the name, a yellow Web2.5 mark followed by a round red "!" on a small plate of the page\'s own colour, the size of the marks in a row. Under the name, in a row, small outlined pills "From site.example" with the site underlined as a link, "Network node", "BTC_PRICE_0_1" and "Part of the site.example package" with a chevron pointing right. Below, cards in two columns: at the left "What it does" and "What it provides" with a small tile glyph before each line, "Codes" and its code, "Not checked" and "Integration L2 \u00b7 Marking provider"; at the right "Health" with a green dot, "Working" in bold and a switch that is on, "Used by" with "No site uses it yet." and "Updates" with its version and the day it was added; under them "What it may do" starts at the left; the last card is cut by the window foot. Nothing overlaps or is cut at a side, the words on the plates are readable in this colour scheme, and no row is lit as if the pointer were on it.',
          action: 'Opened the page of the installed node the provider judged Level 2 and warned of.'
        })
      })
    } finally {
      await closeElectron(app)
      await close(provider.server)
    }
  }, QA_TEST_TIMEOUT_MS * 2)
}
