// Visual QA of Integrations > Loading (the rule "First that answers", the PATH strip and the ladder of loaders): the page at its default
// order from its top, at the ladder and at its foot, with a step lifted mid-drag, with the HTTP step switched on and in a narrow window,
// and of the line Settings > Web3 shows for it; of the site info popover's Loaded from block and Load from page on a name with two records; of a
// name loaded from its server record (the red Unprotected mark) and the page that offers a server set to Ask; of the line that
// names a second source that sent different bytes; and of a site
// holding a broad grant held back from its server (the question and the holding page), each in light and in dark, audited,
// compared with a machine-local pixel baseline and
// written to qa-artifacts/latest/states/ for a reader (npm run qa:report lists them).
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.

import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { CID } from 'multiformats/cid'
import { create as createDigest } from 'multiformats/hashes/digest'
import { afterAll, expect, it } from 'vitest'
import { DEFAULT_LOAD_ORDER, encodeLoadOrder, setMode } from '../../src/protocols/resolution/load-order.js'
import { findSourceQuestion } from '../../src/main/integrations/find-source-sheet.js'
import { clickAddressBarRetrying, runPhase, waitForAddressBarStable } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors, closeElectron, profileDirOf } from '../support/launch-electron.mjs'
import { html, launchShell, QA_TEST_TIMEOUT_MS, startServer } from '../support/qa-helpers.js'
import { captureState, checkState, prepareWindow, type Check, type Rect, type StateSpec } from '../support/qa-visual.js'
import { answerAccepting, answerQuestion, askDevQuestion, devQuestionResults, noNativeDialogs, panelFits, questionGone, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { popoverShown, waitFor, waitForTab } from '../support/smoke-helpers.mjs'
import { savedGrants } from '../web3/first-visit-support.js'
import { chooseLoadFrom, heldQuestion, HOLDING_TITLE, pressHeld, PUBLISHED_TITLES, startReaskRig } from '../web3/reask-support.js'
import { openLoadedFrom } from '../support/site-info-support.js'
import { openIntegrations } from '../support/integrations-page-support.js'
import { ETHFS_ROW, showRows, SWARM_ROW, WEB3_ROW } from '../support/load-order-support.js'
import { openSettings } from '../support/web3sites-kept-support.js'
import { runCommand } from '../support/auth-support.js'
import { ipfsGatewayEnv, startNamedGateway } from '../support/ipfs-gateway-names.js'
import { listSwarmNode, startSwarmNode } from '../support/swarm-fixture.js'
import { GATEWAYS_ROW_ID as IPFS_GATEWAYS, NODE_ROW_ID as IPFS_NODE } from '../../src/packages/ipfs/integration/tests/ipfs-rows.test-helpers.js'

/** Settings > Web3's line saying how old the light client's shipped checkpoint is: it reads a day more each day. */
const CHECKPOINT_AGE: Rect = { x: 700, y: 645, width: 440, height: 30 }

const requested = (process.env['ORIVON_QA_SCHEMES'] ?? 'light,dark').split(',').map((s) => s.trim())
const SCHEMES = requested.filter((s): s is 'light' | 'dark' => s === 'light' || s === 'dark')
if (SCHEMES.length === 0 || SCHEMES.length !== requested.length) {
  throw new Error(`ORIVON_QA_SCHEMES must list "light" and/or "dark", comma-separated; got "${process.env['ORIVON_QA_SCHEMES'] ?? ''}"`)
}

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

const ROWS = '.load-order .lo-row'

async function state (check: Check, app: ElectronApplication, name: string, spec: StateSpec): Promise<void> {
  await prepareWindow(app)
  checkState(check, await captureState(app, name, spec))
}

/** The room left under the table's foot when the page is shown from its foot, in px: enough to see that no line stands under the table, and little enough that the page heading above stays whole. */
const ROOM_UNDER_TABLE = 24

/** The width of the window in the narrow states, in px: at 640 and under the controls of a step move under its note. */
const NARROW_WINDOW = 600

/** The room left over the ladder's head when the page is shown from it, in px: its top corner stays whole. */
const ROOM_OVER_LADDER = 16

/** Shows the page from its top edge, with the ladder's head at the window's top edge (`ladder`), from its end (the rule above the ladder leaves the window and the line under it stands whole), or scrolled just far enough that the foot of the ladder stands `ROOM_UNDER_TABLE` above the window's foot, and leaves the pointer in the empty margin, so no row wears the hover look. */
async function showTable (settings: Page, from: 'top' | 'ladder' | 'foot' | 'end' = 'top'): Promise<void> {
  await settings.evaluate(({ edge, room, over }) => {
    // The column of the page scrolls in a wide window, the frame around it in a narrow one.
    const column = [document.querySelector('.content'), document.querySelector('.layout')].find((each) => each !== null && each.scrollHeight > each.clientHeight + 1) ?? null
    const table = document.querySelector('.load-order')
    column?.scrollTo(0, 0)
    if (edge === 'end') column?.scrollTo(0, column.scrollHeight)
    if (edge === 'ladder' && column !== null && table !== null) column.scrollBy(0, Math.round(table.getBoundingClientRect().top - over))
    if (edge === 'foot' && column !== null && table !== null) column.scrollBy(0, Math.max(0, Math.ceil(table.getBoundingClientRect().bottom - (window.innerHeight - room))))
  }, { edge: from, room: ROOM_UNDER_TABLE, over: ROOM_OVER_LADDER })
  await settings.evaluate(() => { const active = document.activeElement; if (active instanceof HTMLElement) active.blur() })
  await settings.mouse.move(1270, 20)
}

for (const scheme of SCHEMES) {
  it(`Integrations > Loading looks right at its default, mid-drag and with HTTP switched on (${scheme})`, async () => {
    const { app, chrome } = await launchShell({ scheme })
    try {
      await runPhase('visual states of the load order table', async (check) => {
        const settings = await openIntegrations(app, chrome, '/loading')
        await settings.waitForSelector(ROWS)
        await prepareWindow(app)
        await showTable(settings)
        check('eight rows are drawn', await settings.locator(ROWS).count() === 8)
        await state(check, app, `integrations-loading-${scheme}`, {
          expected: 'orivon://settings/integrations/loading is open: the Settings sidebar with its one line "Integrations" highlighted and a small orange dot at its right end, no line nested under it. In the content the line "Integrations / Loading" with a chevron before "Integrations", then the heading "LOADING" in large condensed capitals with a small round count "7" and a small tile holding a numbered-list glyph beside it, the button "Add from a site..." at the right edge, and a short accent-coloured bar under them. Under the bar the rule in much larger condensed capitals, "FIRST THAT ANSWERS", over the muted words "Loaders fetch a site\'s files from where its name points. The first one that answers is used." Under that one framed strip headed "PATH": "You open a name", then, each joined to the next by an arrow, "Orivon\'s IPFS node" (dim and dashed, with a "skipped" tag, the node that is off), "Orivon\'s Swarm node" (ringed as the one that answers), "Files on Ethereum", "Public gateways" with a small "asks first" tag, "Sites on Ethereum", "The site\'s server", and a dashed "The site\'s server" with a "skipped" tag, the HTTP loader that is off; the strip ends on a green-ringed "loaded by Orivon\'s Swarm node" on its own line. Under the strip the top of a framed card headed "LOADERS" with "5 of 7 on, in order" at its right edge and its first step: a ringed "1" on a vertical rail, a tile with Orivon\'s mark, "Site Owner Default" with a small grey "Web?" mark, "Built in" with a green dot and "Working", "Serves the owner\'s default record", the grey note "The record the name\'s owner set as its content, loaded through the rows of its type below", and at the right a switch that is on and two small arrows with the up arrow dimmed. The second step starts at the window foot. Nothing overlaps.',
          action: 'Opened orivon://settings/integrations/loading on a fresh profile.'
        })

        await showTable(settings, 'ladder')
        await state(check, app, `integrations-loading-ladder-${scheme}`, {
          expected: 'The page scrolled so the framed card headed "LOADERS", with "5 of 7 on, in order" at its right edge, starts just under the window top, and the rule and the PATH strip are above the window. The steps stand on one vertical rail, each with a ringed number, a tile with the loader\'s mark, its name in the accent colour with a small grey "Web?" mark, a source line ("Built in", or the site\'s name such as "ipfs.orivon.eth") with a status dot and word ("Working", "Off", or "Needs setup: no Ethereum node" for the two that read Ethereum), a "Serves" line with a record-type chip and "records", a grey note, and at the right a switch and an up and a down arrow: 1 "Site Owner Default" with the up arrow dimmed; 2 "Orivon\'s IPFS node", which is off: its number and its name are grey, its status word is "Off" and its switch is off; 3 "Orivon\'s Swarm node" with its number filled in the accent colour, the small accent words "ANSWERS FIRST" and an "Ask first" button; 4 "Files on Ethereum"; 5 "Public gateways", whose "Ask first" button is lit orange; 6 "Sites on Ethereum", cut by the window foot. All the switches but the second are on, long notes end in an ellipsis and nothing overlaps.',
          action: 'Scrolled the page until the card of loaders starts under the top of the window.'
        })

        await showTable(settings, 'foot')
        await state(check, app, `integrations-loading-foot-${scheme}`, {
          expected: 'The page scrolled so the foot of the card stands above the window foot, in the default order: step 5 "Public gateways" with its orange "Ask first" button, cut at the window top, then 6 "Sites on Ethereum"; the two quieter "No source yet" steps, 7 "Arweave" and 8 "Torrent", each with a dashed grey number, a dimmed tile, "Holds the place of", a record-type chip and "records", a "Find one" button and the arrows, and no switch; 9 "The site\'s server" with the chip "HTTPS"; and 10 "The site\'s server" with the chip "HTTP", dimmed, with a grey number, its switch off and a red "Unprotected" badge before its note "Anyone on the network can change what it sends", its down arrow dimmed. Under the steps a dashed rule and two grey paragraphs, "A loader that is off is skipped. Use the arrows to change which one is asked first." and one beginning "A name can carry several records", then the end of the card with room under it. No red wash, no red line and no "Restore the recommended order" link are shown.',
          action: 'Scrolled the page until the foot of the card of loaders stands above the window foot.'
        })

        await showTable(settings)
        check('the HTTPS row and the Swarm row stand in the window together', await showRows(settings, ['https', SWARM_ROW]))
        const grip = await settings.locator(`${ROWS}[data-id="https"] .drag-grip`).boundingBox()
        const above = await settings.locator(`${ROWS}[data-id="${SWARM_ROW}"]`).boundingBox()
        if (grip === null || above === null) throw new Error('the table is not drawn')
        await settings.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2)
        await settings.mouse.down()
        await settings.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2 - 12, { steps: 3 })
        // The upper half of the Swarm row and clear of the window's top band: a pointer held in that band scrolls the page, and this state is one that holds still.
        await settings.mouse.move(grip.x + grip.width / 2, above.y + above.height * 0.4, { steps: 8 })
        check('the HTTPS row is lifted and a drop line is drawn', await waitFor(async () => await settings.locator(`${ROWS}.drag-lifted`).count() === 1 && await settings.locator('.lo-list .drop-line:not([hidden])').count() === 1))
        await state(check, app, `integrations-loading-dragging-${scheme}`, {
          expected: 'The ladder scrolled so steps 3 to 9 are in the window, with step 9, "The site\'s server" with the chip "HTTPS", lifted: it is a white card with a soft shadow that sits above its neighbours. A thin line in the accent colour marks the gap above step 3, "Orivon\'s Swarm node", between step 2 and step 3; the Swarm step, which the pointer is over, is tinted blue-grey. The other steps stay where they were, each with its ringed number on the rail, its mark tile, its name and grey "Web?" mark, its status line, its "Serves" line, its grey note, a switch and two arrows; the two quieter "No source yet" steps, 7 and 8 ("Arweave" and "Torrent"), have dashed grey numbers, a "Find one" button and the arrows, and no switch. Nothing overlaps. The pointer is the grabbing hand.',
          action: 'Pressed the HTTPS row\'s grip, moved it up into the upper half of the Swarm row and held the button.'
        })
        await settings.keyboard.press('Escape')
        await settings.mouse.up()
        check('Escape set the row down', await waitFor(async () => await settings.locator(`${ROWS}.drag-lifted`).count() === 0))

        await settings.mouse.move(1270, 20)
        await settings.locator(`${ROWS}[data-id="http"] .lo-switch`).click()
        await settings.locator(`${ROWS}[data-id="http"] .lo-switch.armed`).click()
        check('the HTTP row is on and marked', await waitFor(async () => await settings.locator(`${ROWS}[data-id="http"].unprotected`).count() === 1 && await settings.locator('.load-order .lo-warning').isVisible()))
        await showTable(settings, 'end')
        check('the red line is inside the window', await settings.locator('.load-order .lo-warning').evaluate((line) => { const box = line.getBoundingClientRect(); return box.top >= 0 && box.bottom <= window.innerHeight }))
        await state(check, app, `integrations-loading-http-on-${scheme}`, {
          expected: 'The ladder scrolled to the end of the page after the HTTP step, number 10, "The site\'s server" with the chip "HTTP", was switched on: the step has a light red wash and is no longer dimmed, its switch is on, and a red "Unprotected" badge stands before its note "Anyone on the network can change what it sends". Under the steps one red line reads "HTTP sites load under their name in a secure tab, yet anyone on the network can change them. Such a page is marked Unprotected."; under it a dashed rule and the two grey foot paragraphs, the first "A loader that is off is skipped. Use the arrows to change which one is asked first.", the second beginning "A name can carry several records". The card ends with room under it. The down arrow of step 10 is dimmed, since nothing is below it, and steps 6 to 9 above are as they were. The page heading and the rule are above the window.',
          action: 'Pressed On on the HTTP row, then pressed it again when it asked.'
        })
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS * 3)

  it(`Integrations > Loading shows a record type nobody gathers where it is dragged to (${scheme})`, async () => {
    const { app, chrome } = await launchShell({ scheme })
    try {
      await runPhase('visual states of a No source yet row that is moved', async (check) => {
        const page = await openIntegrations(app, chrome, '/loading')
        await page.waitForSelector('.load-order .lo-empty')
        await prepareWindow(app)
        await showTable(page)
        check('the Arweave row and the Web3 row stand in the window together', await showRows(page, ['builtin:no-source-arw', WEB3_ROW]))
        const grip = await page.locator('.load-order .lo-empty[data-record-type="arw"] .drag-grip').boundingBox()
        const above = await page.locator(`${ROWS}[data-id="${WEB3_ROW}"]`).boundingBox()
        if (grip === null || above === null) throw new Error('the table is not drawn')
        await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2)
        await page.mouse.down()
        await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2 - 12, { steps: 3 })
        await page.mouse.move(grip.x + grip.width / 2, above.y + 6, { steps: 8 })
        check('the Arweave row is lifted and a drop line is drawn', await waitFor(async () => await page.locator('.load-order .lo-empty.drag-lifted').count() === 1 && await page.locator('.lo-list .drop-line:not([hidden])').count() === 1))
        await state(check, app, `integrations-loading-gap-dragging-${scheme}`, {
          expected: 'The ladder with the quieter "No source yet" step for "Arweave" (7) lifted from below the "Sites on Ethereum" step (6): a white card with a soft shadow, its dashed number, "Holds the place of Arweave records" and the "Find one" button still in place. A thin line in the accent colour marks the gap above the "Sites on Ethereum" step, between "Public gateways" (5) and it; the "Sites on Ethereum" step, under the pointer, is tinted blue-grey. The other steps keep their places, each with its number on the rail, mark tile, name and grey "Web?" mark, status line, note, switch and two arrows, and nothing overlaps. The pointer is the grabbing hand.',
          action: 'Pressed the grip of the Arweave No source yet row, moved it up to the top edge of the Web3 row and held the button.'
        })
        await page.mouse.up()
        check('the Arweave row sits between the gateways and Web3', await waitFor(async () => (await page.locator('.load-order .lo-list > li').evaluateAll((rows) => rows.map((row) => (row as HTMLElement).dataset['id'] ?? ''))).join() === `owner,${IPFS_NODE},${SWARM_ROW},${ETHFS_ROW},${IPFS_GATEWAYS},builtin:no-source-arw,${WEB3_ROW},builtin:no-source-magnet,https,http`))
        await showTable(page, 'foot')
        await state(check, app, `integrations-loading-gap-moved-${scheme}`, {
          expected: 'The ladder after the drop, scrolled so the foot of its card stands above the window foot, in the order: "Public gateways" (5), then the quieter "Arweave" step (6) with a dashed number, its tile, "No source yet", "Holds the place of Arweave records" and a small "Find one" button at the right edge, then "Sites on Ethereum" (7), then the "Torrent" "No source yet" step (8) with its "Find one" button, then "The site\'s server" with the chip "HTTPS" (9), and last the dimmed "The site\'s server" with the chip "HTTP" (10): its switch is off and a red "Unprotected" badge stands before its note. Under the steps a dashed rule and the two grey foot paragraphs, with room under the card. Nothing is lifted, no drop line is drawn, no step is hovered, no red line is shown, and "Restore the recommended order" is not shown since the eight sources are in their recommended sequence.',
          action: 'Released the Arweave row above the Web3 row.'
        })
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS * 2)

  it(`Integrations > Loading keeps the ladder whole in a narrow window (${scheme})`, async () => {
    const { app, chrome } = await launchShell({ scheme })
    try {
      await runPhase('visual states of the Loading page in a narrow window', async (check) => {
        const page = await openIntegrations(app, chrome, '/loading')
        await page.waitForSelector(ROWS)
        await prepareWindow(app, { width: NARROW_WINDOW, height: 800 })
        await showTable(page)
        checkState(check, await captureState(app, `integrations-loading-narrow-${scheme}`, {
          expected: 'The page in a window 600 px wide: the Settings header over the page with its search field and one row of section names cut at the right edge, and the page filling the width. The line "Integrations / Loading"; the heading "LOADING" with its count "7" and glyph tile, and "Add from a site..." at the right edge of the same line; the accent bar; "FIRST THAT ANSWERS" in condensed capitals on one line over its two-line sentence; and the PATH strip in five short lines of steps (the second step, "Orivon\'s IPFS node", dashed with a "skipped" tag) that ends on the green-ringed "loaded by Orivon\'s Swarm node", every step whole. Under the strip the top of the card "LOADERS" with "5 of 7 on, in order" and the first step "Site Owner Default", its switch and arrows at the right edge. Nothing scrolls sideways and nothing overlaps.',
          action: 'Opened orivon://settings/integrations/loading on a fresh profile in a window 600 px wide.'
        }))
        await showTable(page, 'ladder')
        checkState(check, await captureState(app, `integrations-loading-narrow-ladder-${scheme}`, {
          expected: 'The page in a window 600 px wide, scrolled so the card of loaders starts under the top of the window. Steps 1 to 4 stand on the rail, each with its ringed number, tile and name, status line, "Serves" line and grey note, and the switch and the two arrows stand under the note, in line with the text, instead of at the right edge; long notes wrap onto a second line instead of ending in an ellipsis. Step 2, "Orivon\'s IPFS node", is off: its number and name are grey, its status word is "Off" and its switch is off. Step 3 has its number filled in the accent colour and the small accent words "ANSWERS FIRST". Nothing scrolls sideways and nothing overlaps.',
          action: 'Scrolled the page until the card of loaders starts under the top of the window.'
        }))
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS * 2)

  it(`Integrations > Loading offers to find a source for a record type nobody gathers, and the sheet it opens (${scheme})`, async () => {
    const { app, chrome } = await launchShell({ scheme })
    try {
      await stubNativeDialogs(app)
      await runPhase('visual states of the Find one sheet over the load order', async (check) => {
        const page = await openIntegrations(app, chrome, '/loading')
        await page.waitForSelector('.load-order .lo-empty')
        await prepareWindow(app)
        await showTable(page)
        check('the two No source yet steps stand in the window together', await showRows(page, ['builtin:no-source-arw', 'builtin:no-source-magnet']))
        check('a row for each of the two record types nobody gathers', await page.locator('.load-order .lo-empty').count() === 2)
        const candidate = (id: string, name: string, detail: string, score: 1 | 2 | 3 | 4 | null): { option: { id: string, message: string, detail: string, score: 1 | 2 | 3 | 4 | null }, choose: () => void } =>
          ({ option: { id, message: `Add ${name} to the browser`, detail, score }, choose: () => {} })
        await askDevQuestion(app, findSourceQuestion('arw', [
          candidate('catalogue-0', 'Arweave gateway', 'from Orivon Featured \u00b7 Score L3', 3),
          candidate('catalogue-1', 'Permaweb mirror', 'from Orivon Featured \u00b7 Not rated', null)
        ], false))
        const sheet = await waitQuestion(app)
        await sheet.waitForSelector('.q:not(.arming)')
        const said = await readQuestion(sheet)
        check('the title names the records', said.title === 'Find a source for Arweave records', said.title)
        check('the two sources come first and Not now is selected', said.options.join('|') === 'Add Arweave gateway to the browser|Add Permaweb mirror to the browser|Not now' && said.picked === 'Not now', JSON.stringify(said.options))
        check('the buttons are Cancel and Continue', said.buttons.join('|') === 'Cancel|Continue', said.buttons.join('|'))
        const fit = await panelFits(sheet)
        check('the card sits inside its view, uncut and unscrolled', fit.fits, fit.detail)
        await state(check, app, `integrations-loading-find-one-${scheme}`, {
          expected: 'orivon://settings/integrations/loading is open, scrolled so the two "No source yet" steps stand in the window: step 7 with "Holds the place of Arweave records" and a "Find one" button, step 8 the same for Torrent, then step 9 "The site\'s server" (HTTPS), the dimmed HTTP step 10 and the start of the card\'s foot; the steps above are partly under the panel. Over the page a question panel floats under the address pill with the heading "Find a source for Arweave records", the sentence "Orivon has no source that loads Arweave records. Choose one to add to your browser." and three radio rows: "Add Arweave gateway to the browser" with the dim line "from Orivon Featured \u00b7 Score L3" and a small shield marked L3 at its right edge, "Add Permaweb mirror to the browser" with "from Orivon Featured \u00b7 Not rated" and a Not rated shield, and "Not now", which is the selected one (filled dot, framed row). Under them the buttons Cancel and Continue. The panel is whole inside the window, nothing is cut or overlaps, and no step is hovered.',
          action: 'Opened orivon://settings/integrations/loading on a fresh profile and asked the panel the question the Find one button opens when two catalogue entries list Arweave records, through the test hook.',
          pointer: 'keep'
        })
        await answerQuestion(app, 'Cancel')
        expect(await waitFor(async () => (await devQuestionResults(app)).length === 1)).toBe(true)
        check('Cancel answers with the button that cancels', (await devQuestionResults(app))[0]?.response === 0)
        check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS * 2)

  it(`Settings > Web3 shows the load order as one line that leads to Integrations (${scheme})`, async () => {
    const { app, chrome } = await launchShell({ scheme })
    try {
      await runPhase('visual state of the load order line in Settings', async (check) => {
        const settings = await openSettings(app, chrome, '/web3')
        await settings.waitForSelector('#row-web3-load-order .value')
        await prepareWindow(app)
        await settings.evaluate(() => { document.getElementById('row-web3-load-order')?.scrollIntoView({ block: 'start' }); const active = document.activeElement; if (active instanceof HTMLElement) active.blur() })
        await settings.mouse.move(1270, 20)
        check('the order is one value and the button leads to Integrations', await settings.locator('#row-web3-load-order .value').count() === 1 && await settings.locator('#row-web3-load-order .lo-row').count() === 0)
        await state(check, app, `settings-web3-load-order-line-${scheme}`, {
          expected: 'orivon://settings/web3 is open, scrolled as far as the page goes, with the row "Load sites from" in the lower part of the page: its help text, which says the order is set in Integrations, under Loading, and on the right one grey paragraph that names the sources in use, in order, separated by ", then " (starting "Site Owner Default, then Orivon\'s Swarm node, then Files on Ethereum, then Public gateways (asks first)", going on with "then Sites on Ethereum" and ending "HTTPS The site\'s server"), written out whole over several lines with no ellipsis, and a button "Change in Integrations" beside it. No table of rows, no grips and no On / Ask / Off controls are drawn. Under it stands the last row of the page, "Servers it asks", and the page ends there.',
          action: 'Opened orivon://settings/web3 on a fresh profile and scrolled the Load sites from row to the top.',
          ignore: [CHECKPOINT_AGE]
        })
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)
}

const BLAKE2B_256 = 0xb220
const RAW = 0x55

/** A CID whose hash function Orivon does not read: an IPFS source refuses it when the site is mounted, before it asks anyone for a byte, so the walk goes on to the next source. */
const unreadableCid = (): string => CID.createV1(RAW, createDigest(BLAKE2B_256, new Uint8Array(32).fill(7))).toString()

const page = (title: string): string => `<!doctype html><meta charset="utf-8"><title>${title}</title><body>${title}</body>`

async function closePopover (app: ElectronApplication, chrome: Page): Promise<void> {
  await chrome.click('#web3-score-btn')
  expect(await waitFor(async () => !(await popoverShown(app, '/site-info/')))).toBe(true)
}

for (const scheme of SCHEMES) {
  it(`the site info popover shows where a name's page loaded from, what failed first, and the Load from page (${scheme})`, async () => {
    const sites = { pick: { 'index.html': page('pick ipfs') } }
    const node = await startNamedGateway(sites)
    const publicGateway = await startNamedGateway(sites)
    const swarm = await startSwarmNode()
    const swarmListing = await listSwarmNode()
    const pickSwarm = swarm.addSite({ 'index.html': page('pick swarm') })
    const brokenSwarm = swarm.addSite({ 'index.html': page('broken swarm') })
    const order = encodeLoadOrder(setMode(DEFAULT_LOAD_ORDER, 'https', 'off'))
    const { app, chrome } = await launchShell({
      scheme,
      seedProfile: async (dir: string) => { await writeFile(join(dir, 'settings.json'), JSON.stringify({ version: 1, values: { 'web3.loadOrder': order } })) },
      env: {
        ORIVON_TEST_ETH_FIXTURES: JSON.stringify({
          'pick.eth': { contenthash: `ipfs://${node.roots['pick']!}`, 'content.bzz': `bzz://${pickSwarm}`, 'content.https': 'https://pick.example/' },
          'broken.eth': { contenthash: `ipfs://${unreadableCid()}`, 'content.bzz': `bzz://${brokenSwarm}` }
        }),
        ...ipfsGatewayEnv(publicGateway),
        ORIVON_TEST_DOH: `${publicGateway.url}/dns-query`,
        ORIVON_TEST_IPFS_NODE: node.url,
        ...swarmListing.env
      }
    })
    try {
      await runPhase('visual states of the site info Loaded from block', async (check) => {
        await waitForAddressBarStable(chrome)
        await clickAddressBarRetrying(chrome, 'pick.eth')
        expect((await waitForTab(chrome, { address: 'ipfs://pick.eth/', title: 'pick ipfs' }, 90_000)).ok).toBe(true)
        const popup = await openLoadedFrom(app, chrome)
        await state(check, app, `site-info-loaded-from-${scheme}`, {
          expected: 'The site info popup under the key or shield button is open on its main page for pick.eth. Under the site name and the connection row (a shield, "Connection is secure" and a Web3 Score line) a framed block reads "Loaded from" in grey followed by "Orivon\'s IPFS node · verified" in green, with a "Load from" link and a small down chevron at the right end of the same line. Under it a small grey line "Site Owner Default record". No warning line and no "You chose this source" line. The rows below follow (Certificate, Permissions, Cookies and site data, Site settings). Nothing is cut or overlapping, the last row (Site settings) is fully visible with no scrollbar and no empty band under it, the popup is inside the window.',
          action: 'Opened pick.eth, clicked the shield and its back arrow.'
        })

        await popup.locator('#load-from-open').click()
        await popup.locator('#loading-page .radio-group').waitFor()
        await popup.mouse.move(1, 1)
        await state(check, app, `site-info-load-from-page-${scheme}`, {
          expected: 'The popup shows the Load from page: a back arrow and the title "Load from", the sentence "Where Orivon loads pick.eth from. Only this site changes; the order for every site is in Settings.", then five radio rows. The first, "Your order in Settings", is lit (a filled accent dot, a framed row). Then "IPFS · Orivon\'s IPFS node", "Swarm · Orivon\'s Swarm node", "IPFS · Public gateways" and "HTTPS · The site\'s server (off in your order)", each with a small grey second line such as "its content.ipfs record · verified" where "verified" is green, and "not checked" on the HTTPS row is orange. A line separates them from "Check with a second source" with an off switch at the right end, and a grey help text under it. A line and the link "Change the order for every site" follow the help text, all of it in view with no scrollbar. Text wraps inside the popup, nothing is cut or overlapping.',
          action: 'Pressed "Load from" on the Loaded from block.'
        })
        await closePopover(app, chrome)

        await runCommand(chrome, 'tab.new')
        await clickAddressBarRetrying(chrome, 'broken.eth')
        expect((await waitForTab(chrome, { address: 'bzz://broken.eth/', title: 'broken swarm' }, 90_000)).ok).toBe(true)
        await openLoadedFrom(app, chrome)
        await state(check, app, `site-info-loaded-from-failed-first-${scheme}`, {
          expected: 'The popup is open on its main page for broken.eth. The framed block reads "Loaded from" then "Orivon\'s Swarm node · verified" in green with "Load from" and a chevron at the right end, a grey line "its content.bzz record", and under it a line in orange with a small warning triangle: "Orivon\'s IPFS node could not load it: ..." giving the reason. The text wraps inside the popup, nothing is cut or overlapping.',
          action: 'Opened broken.eth, whose IPFS record Orivon cannot read, clicked the shield and its back arrow.'
        })
      })
    } finally {
      await closeElectron(app)
      await node.close()
      await publicGateway.close()
      await swarm.close()
      swarmListing.dispose()
    }
  }, QA_TEST_TIMEOUT_MS * 3)
}

const twinPage = (title: string): string => `<!doctype html><meta charset="utf-8"><title>${title} (loading)</title><body>${title}<script src="/app.js"></script></body>`

/** The popover, opened again until the comparison with the second source has reached its Loaded from block: it runs after the page is sent, and the shell closes the popover as the reloaded page settles, so a click that closes or misses it is tried again. */
async function openWhenCompared (app: ElectronApplication, chrome: Page): Promise<Page> {
  for (let attempt = 0; attempt < 20; attempt++) {
    try {
      const popup = await openLoadedFrom(app, chrome)
      if (await popup.locator('#loaded-from .loaded-cross.danger').count() === 1) return popup
    } catch {
      // The popover was not there to read; the next attempt opens it.
    }
    if (await popoverShown(app, '/site-info/')) await chrome.click('#web3-score-btn')
    await waitFor(async () => !(await popoverShown(app, '/site-info/')), 3_000)
    await chrome.waitForTimeout(1_000)
  }
  throw new Error('the comparison with the second source did not reach the Loaded from block')
}

for (const scheme of SCHEMES) {
  it(`the site info popover names the source that sent different bytes when the cross-check is on (${scheme})`, async () => {
    const node = await startNamedGateway({ twin: { 'index.html': twinPage('twin'), 'app.js': "document.title = 'twin ipfs'" } })
    const swarm = await startSwarmNode()
    const swarmListing = await listSwarmNode()
    const twinSwarm = swarm.addSite({ 'index.html': twinPage('twin'), 'app.js': "document.title = 'twin swarm'" })
    const order = encodeLoadOrder(setMode(DEFAULT_LOAD_ORDER, 'https', 'off'))
    const { app, chrome } = await launchShell({
      scheme,
      seedProfile: async (dir: string) => { await writeFile(join(dir, 'settings.json'), JSON.stringify({ version: 1, values: { 'web3.loadOrder': order } })) },
      env: {
        ORIVON_TEST_ETH_FIXTURES: JSON.stringify({ 'twin.eth': { contenthash: `ipfs://${node.roots['twin']!}`, 'content.bzz': `bzz://${twinSwarm}` } }),
        ORIVON_TEST_IPFS_NODE: node.url,
        ...swarmListing.env
      }
    })
    try {
      await runPhase('visual state of the cross-check line', async (check) => {
        await waitForAddressBarStable(chrome)
        await clickAddressBarRetrying(chrome, 'twin.eth')
        expect((await waitForTab(chrome, { address: 'ipfs://twin.eth/', title: 'twin ipfs' }, 90_000)).ok).toBe(true)
        const popup = await openLoadedFrom(app, chrome)
        await popup.locator('#load-from-open').click()
        await popup.locator('#cross-check-switch').click()
        expect((await waitForTab(chrome, { address: 'ipfs://twin.eth/', title: 'twin ipfs' }, 90_000)).ok).toBe(true)
        await openWhenCompared(app, chrome)
        await state(check, app, `site-info-cross-check-differs-${scheme}`, {
          expected: 'The site info popup under the key or shield button is open on its main page for twin.eth. The framed block reads "Loaded from" in grey followed by "Orivon\'s IPFS node · verified" in green, with a "Load from" link and a small down chevron at the right end of the same line. Under it a small grey line "Site Owner Default record". Under that a line in red with a small warning triangle before it: "Orivon\'s Swarm node sent different bytes for /app.js". The text wraps inside the popup, nothing is cut or overlapping, the popup is inside the window.',
          action: 'Opened twin.eth, whose Swarm copy has another app.js than its IPFS copy, turned on "Check with a second source" on the Load from page, waited for the page to load again and opened the popup.'
        })
      })
    } finally {
      await closeElectron(app)
      await node.close()
      await swarm.close()
      swarmListing.dispose()
    }
  }, QA_TEST_TIMEOUT_MS * 3)
}

for (const scheme of SCHEMES) {
  it(`a name loaded from its server record wears the Unprotected mark, and a server set to Ask is offered (${scheme})`, async () => {
    const server = await startServer((_req, res) => { html(res, '<!doctype html><meta charset="utf-8"><title>plain home</title><body><h1>A page from a plain HTTP server</h1><p>Nothing vouches for these bytes.</p></body>') })
    const order = encodeLoadOrder(setMode(setMode(DEFAULT_LOAD_ORDER, 'http', 'on'), 'https', 'ask'))
    const { app, chrome } = await launchShell({
      scheme,
      seedProfile: async (dir: string) => { await writeFile(join(dir, 'settings.json'), JSON.stringify({ version: 1, values: { 'web3.loadOrder': order } })) },
      env: {
        ORIVON_TEST_ETH_FIXTURES: JSON.stringify({ 'plain.eth': { 'content.http': `${server.origin}/` }, 'ask.eth': { 'content.https': 'https://site.example/' } }),
        ORIVON_TEST_RECORD_URLS_ON_LOOPBACK: '1'
      }
    })
    try {
      await runPhase('visual states of a name loaded from its server record', async (check) => {
        await clickAddressBarRetrying(chrome, 'plain.eth')
        check('plain.eth loads from the plain HTTP server', (await waitForTab(chrome, { title: 'plain home' }, 60_000)).ok)
        check('the address bar wears the Unprotected mark', await waitFor(async () => await chrome.evaluate(() => document.querySelector('#web3-mark')?.getAttribute('data-mark') === 'Unprotected'), 8_000))
        await state(check, app, `web3-mark-unprotected-${scheme}`, {
          expected: 'A tab at https://plain.eth/ shows the heading "A page from a plain HTTP server" and the line "Nothing vouches for these bytes." in the page area. In the address bar the name "plain.eth" is followed, at the right end of the field, by a small solid red plate that reads "Unprotected" in white, with no orange "Web2" mark beside it; the Web3 Score shield at the left end of the field is drawn in red, as for any Level 1 page. Nothing else in the toolbar is red and nothing overlaps.',
          action: 'Opened plain.eth, whose only record is a content.http record naming a plain HTTP server, with the HTTP row of the load order switched on.'
        })

        await clickAddressBarRetrying(chrome, 'ask.eth')
        check('ask.eth stops at the error page', (await waitForTab(chrome, { title: 'Cannot check this site right now' }, 60_000)).ok)
        await state(check, app, `error-page-ask-server-${scheme}`, {
          expected: 'A tab at ask.eth, shown as the bare name because no source was tried for it, shows the heading "Cannot check this site right now", the line that Orivon could not get what it needs to check this site, and the name ask.eth. Below it a paragraph reads "Its server, site.example, can serve this site instead. Orivon cannot check what a server sends, so it asks first. Nothing has been sent to the server." and a bordered button reads "Load from its server once", then a muted line saying how to load this way every time. The address bar shows the orange "Web2" mark, as for any page at a name that no checked content backs, no text wraps outside the page column and nothing overlaps.',
          action: 'Opened ask.eth, whose only record is a content.https record, with the HTTPS row of the load order set to Ask.'
        })
      })
    } finally {
      await closeElectron(app)
      await server.close()
    }
  }, QA_TEST_TIMEOUT_MS * 3)
}

/** The line of the question that names the server, whose port changes on every run. */
const UNCHECKED_SERVER_LINE: Rect = { x: 188, y: 130, width: 420, height: 60 }

for (const scheme of SCHEMES) {
  it(`a site holding a broad grant is asked before it loads from its server, and holds a page meanwhile (${scheme})`, async () => {
    const rig = await startReaskRig()
    let app: ElectronApplication | undefined
    try {
      const started = await rig.launch({ scheme })
      app = started.app
      const running = app
      const { chrome } = started
      await stubNativeDialogs(running)
      await runPhase('visual states of a site held back from its server', async (check) => {
        const userData = profileDirOf(running) as string
        await clickAddressBarRetrying(chrome, 'reask.eth')
        await answerAccepting(running)
        check('reask.eth loads from its published copy', (await waitForTab(chrome, { title: PUBLISHED_TITLES.reask }, 60_000)).ok)
        check('its broad grant is saved', await waitFor(() => savedGrants(userData, 'https://reask.eth').includes('tcp.connect'), 20_000))
        check('the https row is chosen for it', await chooseLoadFrom(running, chrome, 'https'))
        const panel = await heldQuestion(running, 'reask.eth')
        if (panel === undefined) throw new Error('the question about loading from the server did not open')
        await panel.waitForSelector('.q:not(.arming)')
        const said = await readQuestion(panel)
        check('the question offers the grant and the two answers', said.choices.length === 1 && said.buttons.join('|') === 'Not now|Load from the server', JSON.stringify(said))
        check('the tab shows the holding page', (await waitForTab(chrome, { title: HOLDING_TITLE }, 60_000)).ok)
        // A popup opened before the page committed is held against the page taking the keyboard, and this reload keeps its origin, so it can outlast the choice.
        if (await popoverShown(running, '/site-info/')) await chrome.click('#web3-score-btn')
        check('the site panel is closed', await waitFor(async () => !(await popoverShown(running, '/site-info/')), 3_000))
        await state(check, running, `unchecked-source-question-${scheme}`, {
          expected: 'A question panel floats over the page, directly under the address pill: a header naming reask.eth, the title "reask.eth now loads from its server", the message that Orivon cannot check what the server sends and that reask.eth holds permissions given while its files were checked, one switch row for the permission to reach any server, switched on and drawn as a warning with a red "High" chip left of its switch, no "Switch off what it should not keep" note under it while the switch is on, a bold red line "Press Load from the server twice: it keeps every permission still switched on.", and two readable buttons, Not now (focused) and Load from the server. Text and buttons are fully inside the panel in this colour scheme, nothing is cut, and the page behind shows the holding page.',
          action: 'Granted reask.eth everything on its first visit from IPFS, chose its https row in the site panel and waited for the question to arm.',
          ignore: [UNCHECKED_SERVER_LINE]
        })
        await pressHeld(panel, 'Not now')
        check('the question is gone', await waitFor(async () => await questionGone(running), 20_000))
        check('the holding page stays', (await waitForTab(chrome, { title: HOLDING_TITLE }, 20_000)).ok)
        await state(check, running, `unchecked-source-holding-page-${scheme}`, {
          expected: 'A tab whose address bar reads ipfs://reask.eth/ shows the heading "Orivon is asking before this site loads from its server", under it the paragraph that the name\'s next source is its server, which Orivon cannot check, that the site holds permissions it was given while its files were checked so Orivon asks first, and to answer the question above, or Try again to be asked again, and that another source can be chosen under Load from in the site panel, then the address ipfs://reask.eth in a monospace face, the detail line that a source Orivon cannot check is held back until the person answers, and a Try again button. No question panel is open, and nothing overlaps or is cut.',
          action: 'Pressed Not now on the question, so only the holding page is left.'
        })
      })
    } finally {
      if (app !== undefined) await closeElectron(app)
      await rig.close()
    }
  }, QA_TEST_TIMEOUT_MS * 3)
}
