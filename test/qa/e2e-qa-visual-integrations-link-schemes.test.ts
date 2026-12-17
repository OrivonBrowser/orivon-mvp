// Visual QA of orivon://settings/integrations/type/link-scheme, the Link schemes page: the schemes at the left each with its choice in words, the
// chosen scheme at the right with the three choices as a radio group, the integration that opens it and the PATH strip over both, in a wide window and
// in a narrow one, in light and in dark, audited, compared with a machine-local pixel baseline and written to qa-artifacts/latest/states/ for a reader
// (npm run qa:report lists them).
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import type { Integration } from '../../src/contracts/index.js'
import { choiceInUse, choiceRadio, packetSchemes, schemeLines, showScheme } from '../integrations/link-scheme-support.js'
import { runPhase } from '../support/e2e-helpers.js'
import { builtIn, describeBuiltIns, installedRow, openIntegrations, seedInstalled } from '../support/integrations-page-support.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { captureState, checkState, prepareWindow, type Check, type StateSpec } from '../support/qa-visual.js'
import { waitFor } from '../support/smoke-helpers.mjs'

const requested = (process.env['ORIVON_QA_SCHEMES'] ?? 'light,dark').split(',').map((s) => s.trim())
const SCHEMES = requested.filter((s): s is 'light' | 'dark' => s === 'light' || s === 'dark')
if (SCHEMES.length === 0 || SCHEMES.length !== requested.length) {
  throw new Error(`ORIVON_QA_SCHEMES must list "light" and/or "dark", comma-separated; got "${process.env['ORIVON_QA_SCHEMES'] ?? ''}"`)
}

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** The window width at which the page is one column. */
const NARROW = { width: 700, height: 800 }

/** The schemes this spec seeds an integration or a built-in for, and the choice each one is drawn with: the page lists the others a row the build adds declares, which this spec holds as they are. */
const OWN = ['magnet', 'nostr', 'mailto']
const isOwn = (line: string): boolean => OWN.some((scheme) => line.startsWith(`${scheme}:`))
const nameOf = (line: string): string => line.slice(0, line.indexOf(' '))

/** The lines of the page's list of schemes in the order it draws them, each the scheme and its choice in words. */
async function drawnLines (page: Page): Promise<string[]> {
  return await page.locator('.ls-line').evaluateAll((each) => each.map((line) => `${line.querySelector('.ls-name')?.textContent ?? ''} ${line.querySelector('.ls-text small')?.textContent ?? ''}`))
}

/** What a reader of the picture sees of one line of the list: the tile this spec's integrations draw, the question mark of a scheme nothing opens, or the Orivon mark that the wallet package's row of `bitcoin:` links wears. */
function lineWords (line: string): string {
  const [scheme = '', ...choice] = line.split(' ')
  const tile = scheme === 'magnet:' ? '(tile S)' : scheme === 'nostr:' ? '(tile R)' : scheme === 'mailto:' ? '(a round question mark glyph)' : scheme === 'bitcoin:' ? '(the round blue Orivon mark, a paper plane, not a letter)' : '(a tile of its own, not the question mark)'
  return `"${scheme}" ${tile} "${choice.join(' ')}"`
}

async function state (check: Check, app: ElectronApplication, name: string, spec: StateSpec): Promise<void> {
  await prepareWindow(app)
  checkState(check, await captureState(app, name, spec))
}

for (const scheme of SCHEMES) {
  it(`orivon://settings/integrations/type/link-scheme lists the schemes at the left and the chosen one with its three choices at the right, wide and narrow (${scheme})`, async () => {
    const seedbox: Integration = { type: 'link-scheme', id: 'seedbox', name: 'Seedbox', schemes: ['magnet'] }
    const relay: Integration = { type: 'link-scheme', id: 'relay-client', name: 'Relay client', schemes: ['nostr'] }
    const { app, chrome } = await launchShell({
      scheme,
      seedProfile: (dir: string) => { seedInstalled(dir, [installedRow(seedbox, 'magnet'), installedRow(relay, 'nostr', 'https://relay.example')], [], [builtIn('Torrents in Orivon', 'link-scheme', 'magnet')]) }
    })
    try {
      await runPhase('visual state of the Link schemes page', async (check) => {
        await describeBuiltIns(app, [builtIn('Torrents in Orivon', 'link-scheme', 'magnet')])
        const page = await openIntegrations(app, chrome, '/type/link-scheme')
        const listed = async (): Promise<string[]> => await schemeLines(page)
        const declared = (await packetSchemes(page, OWN)).map((scheme) => `${scheme}:`).sort()
        const readAsExpected = async (): Promise<boolean> => {
          const lines = await listed()
          return JSON.stringify(lines.filter(isOwn)) === JSON.stringify(['magnet: Open through Orivon', 'mailto: Ask each time', 'nostr: Open through Orivon'])
            && JSON.stringify(lines.filter((line) => !isOwn(line)).map(nameOf).sort()) === JSON.stringify(declared)
        }
        check('each scheme reads its choice: the built-in magnet opener, the only integration of nostr: and the one scheme each row the build adds declares (its own choice) open them, mailto: asks', await waitFor(readAsExpected), JSON.stringify(await listed()))
        const drawn = await drawnLines(page)
        check('the list draws every line once: its own three and one for each scheme a row the build adds declares', drawn.length === OWN.length + declared.length, JSON.stringify(drawn))
        const wideLines = drawn.map((line) => `${lineWords(line)}${line.startsWith('magnet:') ? ', raised and outlined as the one chosen' : ''}`).join('; ')
        const narrowLines = drawn.filter((line) => !line.startsWith('magnet:')).map((line) => `${lineWords(line)}${line.startsWith('mailto:') ? ', raised and outlined as the one chosen' : ''}`).join(', ')
        const magnet = await showScheme(page, 'magnet')
        check('magnet: is open through the built-in integration, which is the choice marked Default', await choiceInUse(magnet) === 'Open through Orivon' && (await magnet.locator('.ls-opt', { hasText: 'Default' }).locator('.ls-ox b').allTextContents()).join() === 'Open through Orivon')
        await magnet.locator('.ls-pick').selectOption({ label: 'Seedbox' })
        check('picking Seedbox among the two integrations that open magnet: names it under Open through Orivon', await waitFor(async () => (await page.locator('#scheme-detail .ls-ix-name').allTextContents()).join() === 'Seedbox'))
        check('and the PATH strip says the links open in it', await waitFor(async () => (await page.locator('.path-strip .path-word').allTextContents()).join('|') === 'magnet:|Open through Orivon|opens in Seedbox'))
        await page.mouse.move(1270, 20)
        await state(check, app, `integrations-link-schemes-${scheme}`, {
          expected: 'orivon://settings/integrations/type/link-scheme is open on "Link schemes" at 1280 by 800. In the Settings sidebar the one line "Integrations" (a network glyph) is highlighted at the foot of the list with a small orange dot at its right end, and no line is nested under it. The pane starts with the way back, a small link "Integrations" with a chevron before it and "/ Link schemes" after it, then the title "Link schemes" in large condensed capitals with a round count "' + String(drawn.length) + '" and a glyph in a small tile and, at the far right of that line, the button "Add from a site...", then the sentence "Links such as mailto: and magnet: open in the one you choose here, or the browser asks each time." Under it stands a slim framed box labelled "PATH" with three chips joined by arrows: "You click a magnet: link" (grey, the scheme in a monospace face), "Open through Orivon" with the blue Orivon mark (outlined in the accent colour), and "opens in Seedbox" in a green outline with a round tile S. Below it two boxes side by side. At the left, under the small heading "SCHEMES" with a link glyph, ' + String(drawn.length) + ' lines one under another, each a tile, the scheme in a monospace face and its choice in small grey words: ' + wideLines + '; each with a chevron at its right end. At the right, the box of the chosen scheme, with a small bracket at its top left and bottom right corners: the title "magnet:" in a large monospace face, the small grey label "WHAT IT OPENS" beside "Links that start a file download from a peer-to-peer network.", a dashed rule, the small heading "WHEN A MAGNET: LINK IS CLICKED", and three cards one under another, each with a round radio at its left, a square glyph tile and a bold name over a grey sentence. "Ask each time" (question-mark tile, radio empty): "The next magnet: link asks first, offering each site that opens such links, then Open with your system\'s app, then Cancel." "Open through Orivon" is raised and outlined with a filled radio, the tile S and a small pill "Default" at its right end: "The next magnet: link opens in the integration below.", and under that line a small tile S, the underlined accent-coloured link "Seedbox", a small grey chip "Web?" and a selector reading "Seedbox". "Don\'t open through Orivon" (a monitor glyph, radio empty) is cut by the foot of the window: "The next magnet: link goes straight to your system\'s app, without asking." No row is lit as if the pointer were on it, the two boxes share their top edge and nothing overlaps or is cut except by the window edge.',
          action: 'Described one built-in for the magnet scheme, started with an installed integration for magnet and one for nostr, opened the Link schemes page and picked the installed one for magnet:.'
        })
        await page.locator('#scheme-detail').evaluate((element) => { element.scrollIntoView({ block: 'end' }) })
        await page.mouse.move(1270, 20)
        await state(check, app, `integrations-link-schemes-end-${scheme}`, {
          expected: 'The same page scrolled down until the foot of the chosen scheme\'s box stands at the foot of the window (the way back is cut at the top, the title "Link schemes" with its count and "Add from a site..." and the PATH box stay in view). The three cards of "magnet:" are whole: "Ask each time" with an empty radio, "Open through Orivon" outlined with a filled radio, the tile S, the pill "Default", the link "Seedbox", the chip "Web?" and the selector "Seedbox", and "Don\'t open through Orivon" with an empty radio and a monitor glyph, its sentence on two lines. Under the cards one grey line, "The integration opens the link inside Orivon, without asking.", then the bottom edge of the box with its corner bracket. At the left the ' + String(drawn.length) + ' scheme lines stay as above. Nothing overlaps and nothing is cut.',
          action: 'Scrolled the Link schemes page to the foot of magnet:.'
        })
        await prepareWindow(app, NARROW)
        const mailto = await showScheme(page, 'mailto')
        const open = choiceRadio(mailto, 'mailto', 'Open through Orivon')
        check('mailto: has nothing to open it, so Open through Orivon is disabled and says so, with Add from a site... under it', await open.isDisabled() && (await mailto.textContent() ?? '').includes('No integration opens mailto: links yet') && await mailto.getByRole('button', { name: 'Add from a site…' }).isVisible())
        check('nothing is cut at 700 px: the page is one column', await waitFor(async () => await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)))
        await page.locator('#scheme-detail').evaluate((element) => { element.scrollIntoView({ block: 'start' }) })
        await page.mouse.move(690, 20)
        checkState(check, await captureState(app, `integrations-link-schemes-narrow-${scheme}`, {
          expected: 'orivon://settings/integrations/type/link-scheme?scheme=mailto at 700 by 800, scrolled down so that the lowest scheme line stands at the top and the chosen scheme\'s box fills the rest. The page is one column. The window\'s tab strip and toolbar (its address cut short) stay as they are and Settings\' sidebar has scrolled out of view. At the top the end of the list of schemes: ' + narrowLines + ', each with a chevron; the line above them ("magnet:" with the tile S) is cut by the top of the window. Under the list the box of "mailto:" with a corner bracket at its top left: the title "mailto:" in a large monospace face, "WHAT IT OPENS" beside "Links that start an email.", a dashed rule, the small heading "WHEN A MAILTO: LINK IS CLICKED" and three whole-width cards. "Ask each time" is raised and outlined with a filled radio, a question-mark tile, the sentence "The next mailto: link asks first, offering each site that opens such links, then Open with your system\'s app, then Cancel." on two lines and the pill "Default" at its right. "Open through Orivon" is drawn dimmer than the others, its radio and name grey, a plug glyph in its tile, the sentence "No integration opens mailto: links yet" and, at its right end, the button "Add from a site...". "Don\'t open through Orivon" has an empty radio, a monitor glyph and "The next mailto: link goes straight to your system\'s app, without asking." Under the cards the grey line "The browser asks each time, so nothing opens until you pick." and the foot of the box. The words are whole and nothing overlaps or is cut.',
          action: 'Made the window 700 by 800 and pressed mailto: on the Link schemes page, then scrolled to its choices.'
        }))
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)
}
