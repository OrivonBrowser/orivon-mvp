// Visual QA of Integrations > Loading (Load sites from, in this order): the table at its default order, with a row lifted
// mid-drag, and with the HTTP row switched on, and of the line Settings > Web3 shows for it; of the site info popover's Loaded from block and Load from page on a name with two records; of a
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
import { chooseLoadFrom, heldQuestion, HOLDING_TITLE, pressHeld, startReaskRig } from '../web3/reask-support.js'
import { openLoadedFrom } from '../support/site-info-support.js'
import { openIntegrations } from '../support/integrations-page-support.js'
import { openSettings } from '../support/web3sites-kept-support.js'
import { runCommand } from '../support/auth-support.js'
import { startFixtureGateway } from '../apps/ipfs-gateway/gateway.mjs'
import { startSwarmFixture } from '../apps/swarm-gateway/gateway.mjs'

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

/** Shows the page from its top edge, from its end (the heading above the table leaves the window and the line under the table stands whole), or scrolled just far enough that the foot of the table stands `ROOM_UNDER_TABLE` above the window's foot, and leaves the pointer in the empty margin, so no row wears the hover look. */
async function showTable (settings: Page, from: 'top' | 'foot' | 'end' = 'top'): Promise<void> {
  await settings.evaluate(({ edge, room }) => {
    const column = document.querySelector('.content')
    const table = document.querySelector('.load-order')
    column?.scrollTo(0, 0)
    if (edge === 'end') column?.scrollTo(0, column.scrollHeight)
    if (edge === 'foot' && column !== null && table !== null) column.scrollBy(0, Math.max(0, Math.ceil(table.getBoundingClientRect().bottom - (window.innerHeight - room))))
  }, { edge: from, room: ROOM_UNDER_TABLE })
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
        await showTable(settings, 'foot')
        check('eight rows are drawn', await settings.locator(ROWS).count() === 8)
        await state(check, app, `integrations-loading-${scheme}`, {
          expected: 'orivon://settings/integrations/loading is open: the Settings sidebar with its one line "Integrations" highlighted and a small orange dot at its right end, no line nested under it, and in the content a small link "Integrations" with a chevron pointing left before it over the heading "Loading" with a muted paragraph that starts "Load sites from, in this order." Under it "In this order" on the left and the muted hint "Drag", a dotted-grip character and "or press Alt+Up / Alt+Down" on the right, then one framed list of eight source rows and two more rows among them, all of the same height; the eight sources each start with a small grip of dots. 1 "Site Owner Default" (no badge) with a grey note and the control On | Off with On chosen. 2 an "IPFS" badge, "Orivon\'s IPFS node", a grey note starting "Verified. Runs on this computer", and On | Ask | Off with On chosen. 3 "Swarm", "Orivon\'s Swarm node", On chosen. 4 "EthFS", "Files on Ethereum", a grey note starting "Verified. Read through the Ethereum node you use", On chosen. 5 "Web3", "Sites on Ethereum", a grey note starting "Not checked. Read by the integration that serves web3:// addresses", On chosen. 6 "IPFS", "Public gateways", Ask chosen. Under them, before the two servers, two quieter rows, each starting with the same small grip of dots as the sources above and with no On | Off control: an "Arweave" badge, the grey words "No source yet" and a small button "Find one" at the right edge; then the same for a "Torrent" badge. Then 7 "HTTPS", "The site\'s server", On chosen. 8 "HTTP", "The site\'s server", a red "Unprotected" badge before its note, and the row dimmed with Off chosen. The sources, notes and controls line up in columns, long notes end in an ellipsis and nothing wraps or overlaps. Between each source\'s note and its control sits one small grey "Web?" mark (a small round grey dot before the word, no chip and no "!"), the same on all eight sources and on neither "No source yet" row; it ends before the control and never covers the note. No red wash, no warning line and no "Restore the recommended order" link are shown: the page is scrolled a little, so the foot of the table stands above the window foot with empty space under it, where a warning line or that link would be.',
          action: 'Opened orivon://settings/integrations/loading on a fresh profile.'
        })

        await showTable(settings)
        const grip = await settings.locator(`${ROWS}[data-id="https"] .drag-grip`).boundingBox()
        const above = await settings.locator(`${ROWS}[data-id="swarm-node"]`).boundingBox()
        if (grip === null || above === null) throw new Error('the table is not drawn')
        await settings.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2)
        await settings.mouse.down()
        await settings.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2 - 12, { steps: 3 })
        await settings.mouse.move(grip.x + grip.width / 2, above.y + 6, { steps: 8 })
        check('the HTTPS row is lifted and a drop line is drawn', await waitFor(async () => await settings.locator(`${ROWS}.drag-lifted`).count() === 1 && await settings.locator('.lo-list .drop-line:not([hidden])').count() === 1))
        await state(check, app, `integrations-loading-dragging-${scheme}`, {
          expected: 'The same list with the "HTTPS" row lifted: it has a soft shadow and sits above its neighbours, and a thin line in the accent colour marks the gap above the "Swarm" row, between the "Orivon\'s IPFS node" row and the Swarm row; the Swarm row, which the pointer is over, is tinted grey. The other rows stay where they were, each source still wearing its grey "Web?" mark before its control (the lifted row too), and nothing else changed on the page. The pointer is the grabbing hand.',
          action: 'Pressed the HTTPS row\'s grip, moved it up to the top edge of the Swarm row and held the button.'
        })
        await settings.keyboard.press('Escape')
        await settings.mouse.up()
        check('Escape set the row down', await waitFor(async () => await settings.locator(`${ROWS}.drag-lifted`).count() === 0))

        await settings.mouse.move(1270, 20)
        await settings.locator(`${ROWS}[data-id="http"] .segmented button`, { hasText: /^On$/ }).click()
        await settings.locator(`${ROWS}[data-id="http"] .segmented button.armed`).click()
        check('the HTTP row is on and marked', await waitFor(async () => await settings.locator(`${ROWS}[data-id="http"].unprotected`).count() === 1 && await settings.locator('.load-order .lo-warning').isVisible()))
        await showTable(settings, 'end')
        check('the red line is inside the window', await settings.locator('.load-order .lo-warning').evaluate((line) => { const box = line.getBoundingClientRect(); return box.top >= 0 && box.bottom <= window.innerHeight }))
        await state(check, app, `integrations-loading-http-on-${scheme}`, {
          expected: 'The same list with the "HTTP" row switched on: the row has a light red wash, is no longer dimmed, its "Unprotected" badge is red and On is chosen in a red tint. The page is scrolled to its end, so the page heading "Integrations" with its sentence and its button is above the window and the red line under the list stands whole, with room under it: it reads "HTTP sites load under their name in a secure tab, yet anyone on the network can change them. Such a page is marked Unprotected." The other seven rows and the two "No source yet" rows between the gateways and HTTPS are as before, every source (the HTTP row too, on its red wash) wearing its grey "Web?" mark before its control, nothing overlaps, no "Press again" is left on any button, and no "Restore the recommended order" link is shown, since the rows are in their recommended sequence.',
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
        const grip = await page.locator('.load-order .lo-empty[data-record-type="arw"] .drag-grip').boundingBox()
        const above = await page.locator(`${ROWS}[data-id="ipfs-gateways"]`).boundingBox()
        if (grip === null || above === null) throw new Error('the table is not drawn')
        await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2)
        await page.mouse.down()
        await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2 - 12, { steps: 3 })
        await page.mouse.move(grip.x + grip.width / 2, above.y + 6, { steps: 8 })
        check('the Arweave row is lifted and a drop line is drawn', await waitFor(async () => await page.locator('.load-order .lo-empty.drag-lifted').count() === 1 && await page.locator('.lo-list .drop-line:not([hidden])').count() === 1))
        await state(check, app, `integrations-loading-gap-dragging-${scheme}`, {
          expected: 'orivon://settings/integrations/loading with the "Arweave" "No source yet" row lifted from between the "Public gateways" row and the "Torrent" row: it has a soft shadow and sits above its neighbours, its grip of dots, grey words "No source yet" and "Find one" button still in place, and a thin accent line marks the gap above the "Public gateways" row, between the "Web3" row and the Public gateways row. The eight sources and the "Torrent" row keep their places, each source wearing its grey "Web?" mark before its control, and nothing overlaps. The pointer is the grabbing hand.',
          action: 'Pressed the grip of the Arweave No source yet row, moved it up to the top edge of the Public gateways row and held the button.'
        })
        await page.mouse.up()
        check('the Arweave row sits between Web3 and the gateways', await waitFor(async () => (await page.locator('.load-order .lo-list > li').evaluateAll((rows) => rows.map((row) => (row as HTMLElement).dataset['id'] ?? ''))).join() === 'owner,ipfs-node,swarm-node,ethfs,web3,builtin:no-source-arw,ipfs-gateways,builtin:no-source-magnet,https,http'))
        await showTable(page, 'foot')
        await state(check, app, `integrations-loading-gap-moved-${scheme}`, {
          expected: 'The list after the drop, ten rows of the same height in one frame. In order: the Site Owner Default, "IPFS" "Orivon\'s IPFS node", "Swarm" "Orivon\'s Swarm node", "EthFS" "Files on Ethereum", "Web3" "Sites on Ethereum", then the quieter "Arweave" row with a grip of dots, the grey words "No source yet" and a small "Find one" button at the right edge, then "IPFS" "Public gateways", then the "Torrent" "No source yet" row with its grip and "Find one" button, then "HTTPS", and last the dimmed red-badged "HTTP" row. The Arweave row has no On | Off control and no mark; each source wears its grey "Web?" mark before its control. Nothing is lifted, no drop line is drawn, no row is hovered, and "Restore the recommended order" is not shown since the eight sources are in their recommended sequence: the page is scrolled a little, so the foot of the table stands above the window foot with empty space under it, where that link would be.',
          action: 'Released the Arweave row above the Public gateways.'
        })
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
          expected: 'orivon://settings/integrations/loading is open as in its default state, eight source rows with the "Arweave" and "Torrent" rows reading "No source yet" and a "Find one" button each between the "Public gateways" and "HTTPS" rows. Over the page a question panel floats under the address pill with the heading "Find a source for Arweave records", the sentence "Orivon has no source that loads Arweave records. Choose one to add to your browser." and three radio rows: "Add Arweave gateway to the browser" with the dim line "from Orivon Featured \u00b7 Score L3" and a small shield marked L3 at its right edge, "Add Permaweb mirror to the browser" with "from Orivon Featured \u00b7 Not rated" and a Not rated shield, and "Not now", which is the selected one (filled dot, framed row). Under them the buttons Cancel and Continue. The panel is whole inside the window, nothing is cut or overlaps, and no row of the table is hovered. Each source row wears its grey "Web?" mark before its control.',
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
          expected: 'orivon://settings/web3 is open with the row "Load sites from" at the top of the page: its help text, which says the order is set in Integrations, under Loading, and on the right one grey paragraph that names the sources in use, in order, separated by ", then " (starting "Site Owner Default, then Orivon\'s IPFS node, then Orivon\'s Swarm node, then EthFS Files on Ethereum, then Web3 Sites on Ethereum", going on with "then IPFS Public gateways (asks first)" and ending "HTTPS The site\'s server"), written out whole over several lines with no ellipsis, and a button "Change in Integrations" beside it. No table of rows, no grips and no On / Ask / Off controls are drawn. The rows below (lookup service, your IPFS node, the Swarm switch) follow under it.',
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
    const node = await startFixtureGateway(sites)
    const publicGateway = await startFixtureGateway(sites)
    const swarm = await startSwarmFixture()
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
        ORIVON_TEST_IPFS_GATEWAYS: publicGateway.url,
        ORIVON_TEST_DOH: `${publicGateway.url}/dns-query`,
        ORIVON_TEST_IPFS_NODE: node.url,
        ORIVON_TEST_SWARM_ENDPOINTS: swarm.url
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
    const node = await startFixtureGateway({ twin: { 'index.html': twinPage('twin'), 'app.js': "document.title = 'twin ipfs'" } })
    const swarm = await startSwarmFixture()
    const twinSwarm = swarm.addSite({ 'index.html': twinPage('twin'), 'app.js': "document.title = 'twin swarm'" })
    const order = encodeLoadOrder(setMode(DEFAULT_LOAD_ORDER, 'https', 'off'))
    const { app, chrome } = await launchShell({
      scheme,
      seedProfile: async (dir: string) => { await writeFile(join(dir, 'settings.json'), JSON.stringify({ version: 1, values: { 'web3.loadOrder': order } })) },
      env: {
        ORIVON_TEST_ETH_FIXTURES: JSON.stringify({ 'twin.eth': { contenthash: `ipfs://${node.roots['twin']!}`, 'content.bzz': `bzz://${twinSwarm}` } }),
        ORIVON_TEST_IPFS_NODE: node.url,
        ORIVON_TEST_SWARM_ENDPOINTS: swarm.url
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
          expected: 'A tab at https://ask.eth/ shows the heading "Cannot check this site right now", the line that Orivon could not get what it needs to check this site, and the name ask.eth. Below it a paragraph reads "Its server, site.example, can serve this site instead. Orivon cannot check what a server sends, so it asks first. Nothing has been sent to the server." and a bordered button reads "Load from its server once", then a muted line saying how to load this way every time. The address bar shows the orange "Web2" mark, as for any page at a name that no checked content backs, no text wraps outside the page column and nothing overlaps.',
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
        check('reask.eth loads from IPFS', (await waitForTab(chrome, { title: 'reask from ipfs' }, 60_000)).ok)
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
