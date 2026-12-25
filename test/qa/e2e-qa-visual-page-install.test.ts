// Visual QA of what a page's request to add a package shows: the sheet that asks (an add, then an update that lists only what is new) under the
// address bar over the page that asked, and the bubble that says it was added. Light and dark, audited, compared with a machine-local pixel
// baseline and written to qa-artifacts/latest/states/ for a reader (npm run qa:report lists them). The asking page is a loopback origin whose port
// changes, so the address pill and the "Asked by" line are left out of the comparison.
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { runPhase } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { QA_TEST_TIMEOUT_MS, launchShell } from '../support/qa-helpers.js'
import { captureState, checkState, type Rect } from '../support/qa-visual.js'
import { windowGeometry } from '../support/qa-evidence.mjs'
import { stubNativeDialogs } from '../support/question-support.js'
import { warningFacts } from '../../src/trust/warning-words.js'
import type { SheetView } from '../../src/main/page-install/sheet-view.js'
import { overlayShown } from '../support/auth-support.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { armInstall, askDevSheet, askingPage, devSheetAnswers, launchWithShelf, outcomeOf, pressCancel, pressInstall, pressMain, publishShelf, readSheet, waitBubble, waitSheet } from '../integrations/page-install-support.js'
import type { Published } from '../integrations/page-install-support.js'
import { PACKAGE_ID } from '../integrations/page-install-support.js'

const requested = (process.env['ORIVON_QA_SCHEMES'] ?? 'light,dark').split(',').map((s) => s.trim())
const SCHEMES = requested.filter((s): s is 'light' | 'dark' => s === 'light' || s === 'dark')
if (SCHEMES.length === 0 || SCHEMES.length !== requested.length) {
  throw new Error(`ORIVON_QA_SCHEMES must list "light" and/or "dark", comma-separated; got "${process.env['ORIVON_QA_SCHEMES'] ?? ''}"`)
}

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

/** The address text of the fixture page: its port changes on every run. */
const FIXTURE_ADDRESS: Rect = { x: 240, y: 44, width: 260, height: 24 }

const request = (version: Published): { address: string, sha256: string, package: string } => ({ address: version.address, sha256: version.sha256, package: PACKAGE_ID })

/** Where `selector` is in the window's picture, with a margin, read from the overlay page that draws it. */
async function rectOf (app: ElectronApplication, overlay: Page, selector: string): Promise<Rect> {
  const view = (await windowGeometry(app))[0]?.views.find((candidate) => candidate.visible && candidate.url === overlay.url())
  if (view === undefined) throw new Error('the overlay is not in the window')
  const box = await overlay.evaluate((css) => { const { x, y, width, height } = document.querySelector(css)?.getBoundingClientRect() ?? { x: 0, y: 0, width: 0, height: 0 }; return { x, y, width, height } }, selector)
  return { x: Math.floor(view.bounds.x + box.x) - 3, y: Math.floor(view.bounds.y + box.y) - 3, width: Math.ceil(box.width) + 6, height: Math.ceil(box.height) + 6 }
}

const SHEET_LOOK = 'Under the address bar, near its left edge, a card of the browser (not the page) sits over the page behind it. At its top a square letter tile "S" beside the package\'s name block: the bold title, then a muted line with the shortened address of the package\'s files (not a verified publisher, so no tick), then the line "Package com.example.fixture.shelf · version '

for (const scheme of SCHEMES) {
  it(`the sheet a page's request to add a package shows, and the bubble after it, over the page that asked (${scheme})`, async () => {
    const shelf = await publishShelf()
    const { app, chrome } = await launchWithShelf(shelf, [], scheme)
    const closers: Array<() => Promise<void>> = []
    try {
      await stubNativeDialogs(app)
      await runPhase('visual states of the install sheet and its bubble', async (check) => {
        const asker = await askingPage(app, chrome, 'visual-install')
        closers.push(asker.site.close)
        await armInstall(asker.site, asker.view, request(shelf.v1))

        // ---- the sheet that asks to add ----
        await pressInstall(asker.view)
        const add = await waitSheet(app)
        await add.waitForSelector('.install-sheet:not(.arming)')
        const text = await readSheet(add)
        check('the add sheet is titled with the package and has Cancel and Add', text.title === 'Add "Shelf" to Orivon?' && text.buttons.join() === 'Cancel,Add', JSON.stringify(text))
        checkState(check, await captureState(app, `page-install-add-sheet-${scheme}`, {
          expected: `${SHEET_LOOK}1.0.0 · 1 integration". Under the header two short fact lines, "Web3 Score: Not rated" and "Uses from your browser: none", each with a muted label before its colon. Then a heading "It can:" over two rows: one with a small search glyph and the words "Search engine" followed by the muted name "Shelf finder", and one with a network glyph and the words "Search engine: receives what you type in the address bar". Under the rows the muted lines "Asked by http://127.0.0.1:..." and "The package matches the hash the page gave:" with the shortened hash (sha256:, an ellipsis in the middle) whole on the next line. At the bottom two buttons: Cancel on the left, outlined and carrying the focus ring, and Add on the right, filled in the accent colour and not dimmed. Nothing is cut, nothing overlaps, there is no scrollbar, and the page behind is still readable and not dimmed.`,
          action: 'Opened a page registered as a site, put a button on it whose click asks to install a one-integration package from an ipfs address with its hash, pressed it with a real click and waited out the sheet\'s guard.',
          audit: { pages: [add], verticalScroll: 'forbid' },
          ignore: [FIXTURE_ADDRESS, await rectOf(app, add, '.is-asked')],
          pointer: 'keep'
        }))
        await pressMain(add)
        check('Add installs it', (await outcomeOf(asker.site, asker.view, 1)).outcome === 'installed')

        // ---- the bubble that says it was added ----
        const bubble = await waitBubble(app)
        const box = await bubble.evaluate(() => { const { x, y, width, height } = document.querySelector('.install-bubble')?.getBoundingClientRect() ?? { x: 0, y: 0, width: 0, height: 0 }; return { x, y, width, height } })
        // The pointer on the bubble holds it open for as long as the picture takes.
        await bubble.mouse.move(box.x + 12, box.y + box.height / 2)
        checkState(check, await captureState(app, `page-install-bubble-${scheme}`, {
          expected: 'Under the toolbar at the top right of the window, a small card of the browser with a round-cornered letter tile "S", the words "Shelf was added" (the name in bold) and, at its right, two small buttons: Open filled in the accent colour and Manage outlined. The page behind is not dimmed. Nothing is cut or overlaps.',
          action: 'Pressed Add on the sheet and waited for the bubble that follows, then rested the pointer on it so it stays.',
          audit: { pages: [bubble], verticalScroll: 'forbid' },
          ignore: [FIXTURE_ADDRESS],
          pointer: 'keep'
        }))
        await bubble.keyboard.press('Escape').catch(() => undefined)
        check('Escape closes the bubble', await waitFor(async () => !(await overlayShown(app, 'install-bubble'))))

        // ---- the sheet that asks to update ----
        await armInstall(asker.site, asker.view, request(shelf.v2))
        await pressInstall(asker.view)
        const update = await waitSheet(app)
        await update.waitForSelector('.install-sheet:not(.arming)')
        const change = await readSheet(update)
        check('the update sheet says what moves and lists only what is new', change.title === 'Update "Shelf"?' && change.change === '1.0.0 -> 1.1.0' && change.heading === 'It can now also:' && change.rows.length === 2 && change.rows[0]?.includes('Second finder') === true, JSON.stringify(change))
        checkState(check, await captureState(app, `page-install-update-sheet-${scheme}`, {
          expected: 'Under the address bar a card of the browser. The bold title reads "Update "Shelf"?" and under the letter tile\'s name block, after the package line, a bold line "1.0.0 -> 1.1.0". Then the two short fact lines "Web3 Score: Not rated" and "Uses from your browser: none", and the heading reads "It can now also:" over exactly two rows: a search glyph with the words "Search engine" and the muted name "Second finder", then the network-glyph row "Search engine: receives what you type in the address bar" (and no row for "Shelf finder", which the installed version already had). Under it the muted "Asked by" line and the hash line with the whole shortened hash. At the bottom Cancel on the left, outlined with the focus ring, and Update on the right, filled in the accent colour. Nothing is cut or overlaps.',
          action: 'On the same page, put a button on it whose click asks for the next version of the package it added, which brings one more search engine, pressed it and waited out the guard.',
          audit: { pages: [update], verticalScroll: 'forbid' },
          ignore: [FIXTURE_ADDRESS, await rectOf(app, update, '.is-asked')],
          pointer: 'keep'
        }))
        await pressCancel(update)
        check('Cancel keeps the version that is installed', (await outcomeOf(asker.site, asker.view, 2)).outcome === 'cancelled')
      })
    } finally {
      for (const close of closers) await close().catch(() => undefined)
      await closeElectron(app)
      await shelf.close()
    }
  }, QA_TEST_TIMEOUT_MS * 4)
}

/** What the sheet says of a package a Web3 Score provider warns about: the warning first, in red, then the lines the question for a site gives, and Add that wants two presses. */
const WARNED_VIEW: SheetView = {
  mode: 'add',
  title: 'Add "Shelf" to Orivon?',
  name: 'Shelf',
  picture: undefined,
  byline: 'ipfs://bafybeigdyr…55fbzdi',
  verified: false,
  badge: { level: 3, by: 'Attila' },
  packageLine: 'Package com.example.fixture.shelf · version 1.0.0 · 1 integration',
  change: undefined,
  heading: 'It can:',
  rows: [{ kind: 'type', type: 'search', names: ['Shelf finder'] }],
  nothingNew: false,
  note: undefined,
  losses: [],
  facts: [...warningFacts([{ by: 'Kann', kind: 'malware' }]), 'Web3 Score: L3 by Attila', 'Checked: 12 tests passed', 'Integration: Shelf finder L2 by Attila', 'Shown as Medium because Attila rates https://store.example Level 4.'],
  askedBy: 'Asked by https://store.example',
  hashLine: 'The package matches the hash the page gave: sha256:0123456…abcdef',
  button: 'Add',
  risky: true,
  twice: 'Press Add twice: a Web3 Score provider warns about this package.',
  guardMs: 500
}

for (const scheme of SCHEMES) {
  it(`the sheet for a package a provider warns about draws the facts the question for a site draws, and Add takes two presses (${scheme})`, async () => {
    const { app } = await launchShell({ scheme })
    try {
      await runPhase('visual state of the warned install sheet', async (check) => {
        await askDevSheet(app, WARNED_VIEW)
        const sheet = await waitSheet(app)
        await sheet.waitForSelector('.install-sheet:not(.arming)')
        const text = await sheet.evaluate(() => ({
          facts: [...document.querySelectorAll('.is-fact')].map((fact) => (fact.textContent ?? '').replace(/\s+/g, ' ').trim()),
          warned: [...document.querySelectorAll('.is-fact-warning')].length,
          twice: (document.querySelector('.is-twice')?.textContent ?? '').trim()
        }))
        check('the warning is the first fact and the only red one, then the score, the tests, the node connection and the softened line', text.warned === 1 && text.facts.length === 5 && text.facts[1] === 'Web3 Score: L3 by Attila' && text.facts[2] === 'Checked: 12 tests passed', JSON.stringify(text))
        check('the sheet says why Add takes two presses', text.twice === WARNED_VIEW.twice, JSON.stringify(text))
        checkState(check, await captureState(app, `page-install-warned-sheet-${scheme}`, {
          expected: 'Under the address bar, near its left edge, a card of the browser sits over the new-tab page. At its top a square letter tile "S" beside the bold title "Add "Shelf" to Orivon?", a muted line with the shortened address, the score badge, and "Package com.example.fixture.shelf · version 1.0.0 · 1 integration". Directly under that header a list of five short lines: the first, a provider\'s warning about malware, whole in red and bold; then "Web3 Score: L3 by Attila", "Checked: 12 tests passed", "Integration: Shelf finder L2 by Attila" and "Shown as Medium because Attila rates https://store.example Level 4.", each with a muted label before its colon (the last has none). Under them the heading "It can:" over one row, a search glyph with "Search engine" and the muted name "Shelf finder". Then the muted "Asked by https://store.example" and hash lines. Above the buttons one bold red line, "Press Add twice: a Web3 Score provider warns about this package." At the bottom Cancel on the left, outlined with the focus ring, and Add on the right, filled in the accent colour and not dimmed. Nothing is cut, nothing overlaps, there is no scrollbar.',
          action: 'Put the install sheet to the person through the e2e hook with a view whose provider warns about the package, and waited out the guard.',
          audit: { pages: [sheet], verticalScroll: 'forbid' },
          pointer: 'keep'
        }))
        await pressMain(sheet)
        check('Add took the second press and the hook was answered once with an add', JSON.stringify(await devSheetAnswers(app)).includes('add'), JSON.stringify(await devSheetAnswers(app)))
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS * 2)
}
