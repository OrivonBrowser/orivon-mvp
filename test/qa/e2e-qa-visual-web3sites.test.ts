// Visual QA of Settings > Web3sites: both lists filled, one row open, its data exported, and both lists empty, each in light and in dark,
// audited, compared with a machine-local pixel baseline and written to qa-artifacts/latest/states/ for a reader
// (npm run qa:report lists them). The sites kept offline are kept in the profile with their grants, as an allowed
// first visit leaves them, at an address a protocol serves; the sites using permissions are made with the test seam's grant.
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.

import AdmZip from 'adm-zip'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import type { Integration } from '../../src/contracts/index.js'
import { markColor } from '../../src/renderer/pages/settings/passwords/passwords-model.js'
import { appManifest, grantApp, pageCall, startAppServer } from '../app-behaviours/app-behaviour-support.js'
import { runPhase, shellWindowCount } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { answerQuestion, noNativeDialogs, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { captureState, checkState, prepareWindow, type Check, type StateSpec } from '../support/qa-visual.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { closeSiteTab, exportButton, importButton, removeChoice, removeChoices, visitInNewTab } from '../support/web3site-data-support.js'
import { openWeb3site } from '../support/web3sites-support.js'
import { devGrant, grantRequest, keepSiteOffline, keptSiteFiles, manifestOf, openSettings } from '../support/web3sites-kept-support.js'
import { feedText } from '../integrations/catalogue-support.js'
import { keepCatalogueFeed, seedFixtureProtocol, seedInstalledIntegrations } from '../integrations/seed-support.js'

const requested = (process.env['ORIVON_QA_SCHEMES'] ?? 'light,dark').split(',').map((s) => s.trim())
const SCHEMES = requested.filter((s): s is 'light' | 'dark' => s === 'light' || s === 'dark')
if (SCHEMES.length === 0 || SCHEMES.length !== requested.length) {
  throw new Error(`ORIVON_QA_SCHEMES must list "light" and/or "dark", comma-separated; got "${process.env['ORIVON_QA_SCHEMES'] ?? ''}"`)
}

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

/** The address every loopback site is shown at. */
const FIXED_ORIGIN = 'http://127.0.0.1:47000'

/** The port of a loopback site changes with every run and would change the pixels: every page that shows one is shown with the same port, and a site's mark, whose colour is worked out from its address, wears the colour that address has. */
async function fixPort (...pages: Page[]): Promise<void> {
  for (const page of pages) {
    await page.evaluate((fixed) => {
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
      for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) node.textContent = (node.textContent ?? '').replace(/127\.0\.0\.1:\d{4,5}/g, fixed.origin.slice('http://'.length))
      for (const row of document.querySelectorAll<HTMLElement>('.w3s-toggle')) {
        if (row.querySelector('.w3s-domain')?.textContent === fixed.origin) row.querySelector<HTMLElement>('.w3s-icon.mark')?.setAttribute('data-color', fixed.color)
      }
    }, { origin: FIXED_ORIGIN, color: markColor(FIXED_ORIGIN) })
  }
}

/** The page draws its rows again when a list changes, which replaces the element a locator names half way through a scroll; scrolling inside the page meets no replaced element. */
async function scrollTo (settings: Page, selector: string, block: ScrollLogicalPosition = 'nearest'): Promise<void> {
  await settings.evaluate(([css, at]) => { document.querySelector(css as string)?.scrollIntoView({ block: at as ScrollLogicalPosition }) }, [selector, block])
}

/** A row under the pointer is drawn lighter, so the pointer is left in the empty margin of the page and no row wears that look. */
async function state (check: Check, app: ElectronApplication, name: string, spec: StateSpec, settings?: Page): Promise<void> {
  await prepareWindow(app)
  if (settings !== undefined) await settings.mouse.move(1180, 300)
  checkState(check, await captureState(app, name, spec))
}

for (const scheme of SCHEMES) {
  it(`Settings > Web3sites looks right with both lists filled, and with a row open (${scheme})`, async () => {
    const keptSites = {
      alpha: keptSiteFiles('web3sites.visual.alpha', 'Kept alpha site', '1.0.0'),
      bare: keptSiteFiles('web3sites.visual.bare', 'Kept bare site', '2.1.0')
    }
    const exportFolder = mkdtempSync(join(tmpdir(), 'orivon-web3sites-visual-'))
    const exportPath = join(exportFolder, 'web3sites-export-visual.orivon-site.zip')
    const { app, chrome } = await launchShell({ scheme, seedProfile: seedFixtureProtocol })
    try {
      await runPhase('visual states of Settings > Web3sites with sites', async (check) => {
        check('the shell has its windows', await waitFor(async () => await shellWindowCount(app) >= 2))
        for (const [key, files] of Object.entries(keptSites)) await keepSiteOffline(app, `https://${key}.fixproto.orivon`, files)
        await devGrant(app, grantRequest('http://127.0.0.1:47621', manifestOf('app.orivon.web3sites-visual.first', 'Permissions first site')))
        await devGrant(app, grantRequest('http://127.0.0.1:47622', manifestOf('app.orivon.web3sites-visual.second', 'A second site that names itself with many more words than a row has room for, and then goes on to say a great deal more about itself than anyone will ever read')))
        const settings = await openSettings(app, chrome, '/apps')
        await settings.waitForSelector('.w3s-list[data-list="permissions"] li.w3s-site')
        const bare = await openWeb3site(settings, 'Kept bare site')
        await bare.locator('.perm[data-capability="fs"] .switch').click()
        await bare.locator('.w3s-toggle').click()
        check('the bare site shows No permissions', await waitFor(async () => (await settings.locator('li.w3s-site', { hasText: 'Kept bare site' }).locator('.w3s-summary').textContent()) === 'No permissions · Version 2.1.0'))
        check('both lists are filled: two sites kept offline and two using permissions, all closed', await settings.locator('.w3s-list[data-list="kept"] li.w3s-site').count() === 2 && await settings.locator('.w3s-list[data-list="permissions"] li.w3s-site').count() === 2 && await settings.locator('.w3s-panel').count() === 0)
        await state(check, app, `web3sites-groups-${scheme}`, {
          expected: 'orivon://settings/apps is open with "Web3sites" selected in the navigation. Under the intro line there are two groups. "Kept offline" holds two rows, "Kept alpha site" and "Kept bare site", each with a round coloured letter mark, the name over its address in smaller grey text, and on the right the grey summary, "1 permission · Version 1.0.0" and "No permissions · Version 2.1.0", then a chevron pointing right. "Using permissions" holds two rows with the same parts, "A second site that names itself ..." (its long name cut with an ellipsis, and the summary "1 permission" beside it whole and against the chevron, with the address under the name whole) and "Permissions first site". Rows are in name order inside each group, all closed, aligned on the same left and right edges. No row is lit as if the pointer were on it. Nothing overlaps and nothing is cut except the one long name.',
          action: 'Kept two Web3sites offline as an allowed first visit leaves them, switched the permission of one off, granted two loopback sites a permission, and opened orivon://settings/apps.'
        }, settings)
        const open = await openWeb3site(settings, 'Permissions first site')
        await open.locator('.w3s-panel').waitFor()
        await settings.evaluate(() => { const active = document.activeElement; if (active instanceof HTMLElement) active.blur() })
        await scrollTo(settings, 'li.w3s-site.open')
        check('one row is open, with its panel', await settings.locator('.w3s-panel').count() === 1 && await open.locator('.w3s-toggle').getAttribute('aria-expanded') === 'true')
        await state(check, app, `web3sites-row-open-${scheme}`, {
          expected: 'The same page with the row "Permissions first site" open: its chevron points down and under the row, indented past the mark, a "Permissions" heading with one line in orange, a globe icon and "Connect to 127.0.0.1", and a switch on its right that is on, then a "Tunnel for this site" label with a grey sentence that wraps onto two lines (it says what the choice Off means and that the proxy has no address yet) and a drop-down on the right, then the grey line "Keeps 0 bytes of files.", then a bar with four buttons level with each other: on the left "Open folder" with a folder icon, drawn dimmed, "Export..." with a download arrow icon beside it, an ordinary button, and "Import..." with an arrow-into-a-tray icon, and on the right "Delete..." with a trash icon in red text on a red-edged button. The other three rows stay closed and none is lit as if the pointer were on it. The panel is inside the page, its switch and drop-down are fully visible and nothing overlaps.',
          action: 'Opened the row of the site using a permission.'
        }, settings)
        await stubNativeDialogs(app, { save: exportPath })
        const save = exportButton(open)
        await save.click()
        const status = open.locator('.w3s-status')
        check('the export says where it went and what it holds', await waitFor(async () => (await status.textContent().catch(() => null)) === 'Exported to web3sites-export-visual.orivon-site.zip: its files, browser storage and permissions.'))
        await settings.evaluate(() => { const active = document.activeElement; if (active instanceof HTMLElement) active.blur() })
        await scrollTo(settings, '.w3s-status')
        await state(check, app, `web3sites-exported-${scheme}`, {
          expected: 'The same row still open, and under the bar of four buttons ("Open folder" dimmed, "Export...", "Import..." and the red "Delete...") one grey line of small text that reads "Exported to web3sites-export-visual.orivon-site.zip: its files, browser storage and permissions." It sits whole inside the panel, wraps inside it if it is long, and does not overlap the buttons above it. No row is lit as if the pointer were on it.',
          action: 'Pressed Export in the open row and saved to a file.'
        }, settings)
        const delete_ = open.locator('.w3s-actions .btn.danger')
        await delete_.click()
        await settings.evaluate(() => { const active = document.activeElement; if (active instanceof HTMLElement) active.blur() })
        check('Delete is armed and says so', await waitFor(async () => (await delete_.textContent()) === 'Click again to delete'))
        await state(check, app, `web3sites-delete-armed-${scheme}`, {
          expected: 'The same row still open, and under the grey "Keeps 0 bytes of files." line a bar of four buttons: on the left "Open folder" with a folder icon, drawn dimmed because this site keeps no files, "Export..." with a download arrow icon beside it and "Import..." an ordinary button, and on the right a solid red button with white text "Click again to delete", no icon. The red button is fully visible inside the panel, level with the folder button, nothing overlaps and no row is lit as if the pointer were on it.',
          action: 'Pressed Delete once in the open row, which arms it.'
        }, settings)
      })
    } finally {
      await closeElectron(app)
      rmSync(exportFolder, { recursive: true, force: true })
    }
  }, QA_TEST_TIMEOUT_MS * 3)

  it(`Settings > Web3sites lists what a site added to the browser, unticked, on its armed Delete (${scheme})`, async () => {
    const ATLAS = 'https://atlas.example'
    const { app, chrome } = await launchShell({
      scheme,
      seedProfile: async (dir: string) => {
        const feed = await keepCatalogueFeed(dir, feedText('Atlas picks', [{ address: 'fixture.eth', name: 'Fixture entry' }]))
        seedInstalledIntegrations(dir, ATLAS, [
          { type: 'web3-score', id: 'score', name: 'Atlas score', address: 'atlas.eth' },
          { type: 'catalogue', id: 'picks', name: 'Atlas picks', feed },
          { type: 'library', id: 'helper', name: 'Atlas helper', library: 'lib.helper@1.0.0', module: 'lib/helper.wasm', hash: 'a'.repeat(64) } as unknown as Integration
        ])
      }
    })
    try {
      await runPhase('visual states of an armed Delete of a site that added integrations', async (check) => {
        await devGrant(app, grantRequest(ATLAS, manifestOf('app.orivon.web3sites-visual.atlas', 'Atlas site')))
        const settings = await openSettings(app, chrome, '/apps')
        const open = await openWeb3site(settings, 'Atlas site')
        await open.locator('.w3s-actions').waitFor()
        const remove = open.locator('.w3s-actions .btn.danger')
        check('Delete says nothing of integrations before it is pressed', await open.locator('#w3s-armed-integrations').count() === 0)
        await remove.click()
        await settings.evaluate(() => { const active = document.activeElement; if (active instanceof HTMLElement) active.blur() })
        const line = open.locator('#w3s-armed-integrations')
        check('the armed Delete says the integrations and extensions the site added stay unless ticked', await waitFor(async () => (await line.textContent().catch(() => null)) === 'Press again to delete. What integrations keep for the site goes with it too, including lasting addresses, which can then never be updated again. The integrations and extensions atlas.example added to your browser stay there unless you tick them:', 15_000), String(await line.textContent().catch(() => null)))
        check('and lists each integration with its box unticked, and not the library', JSON.stringify(await removeChoices(open)) === JSON.stringify(['Atlas score (Web3 Score)|unticked', 'Atlas picks (catalogue)|unticked']))
        const libraries = open.locator('#w3s-armed-libraries')
        check('and says the library stays while an integration does', await waitFor(async () => (await libraries.textContent().catch(() => null)) === 'Its libraries stay while an integration of atlas.example stays: Atlas helper.', 15_000), String(await libraries.textContent().catch(() => null)))
        await scrollTo(settings, 'li.w3s-site.open', 'end')
        await state(check, app, `web3sites-delete-armed-integrations-${scheme}`, {
          expected: 'orivon://settings/apps with the row "Atlas site" open. Under the grey stored line, the bar of buttons ("Open folder" dimmed, "Export...", "Import..." and on the right a solid red button with white text "Click again to delete"), under the bar small red text that wraps onto several lines and reads "Press again to delete. What integrations keep for the site goes with it too, including lasting addresses, which can then never be updated again. The integrations and extensions atlas.example added to your browser stay there unless you tick them:", and under that text two rows, each a small square box with nothing in it followed by a name and a grey kind in brackets: "Atlas score (Web3 Score)" and "Atlas picks (catalogue)". Both boxes are empty. Under the two rows, one line of small grey text that reads "Its libraries stay while an integration of atlas.example stays: Atlas helper." The rows and that line sit whole inside the panel, aligned on the left with the red text above, and do not overlap the buttons; the grey line is the last content before the bottom edge of the window. No row is lit as if the pointer were on it.',
          action: 'Granted a site a permission with two installed integrations and a library that it offered, opened its row in Settings and pressed Delete once.'
        }, settings)
        await removeChoice(open, 'Atlas score').check()
        await settings.evaluate(() => { const active = document.activeElement; if (active instanceof HTMLElement) active.blur() })
        check('ticking a box keeps Delete armed and ticks only that row', await remove.textContent() === 'Click again to delete' && JSON.stringify(await removeChoices(open)) === JSON.stringify(['Atlas score (Web3 Score)|ticked', 'Atlas picks (catalogue)|unticked']))
        check('and the library still stays', (await libraries.textContent().catch(() => null)) === 'Its libraries stay while an integration of atlas.example stays: Atlas helper.')
        await scrollTo(settings, 'li.w3s-site.open', 'end')
        await state(check, app, `web3sites-delete-armed-integrations-ticked-${scheme}`, {
          expected: 'The same armed Delete as before, with the first row "Atlas score (Web3 Score)" now having its box filled in the accent colour with a white tick, and the second row "Atlas picks (catalogue)" still having an empty box. The red button still reads "Click again to delete". The grey line under the rows still reads "Its libraries stay while an integration of atlas.example stays: Atlas helper." Nothing moved or overlaps, and no row is lit as if the pointer were on it.',
          action: 'Ticked the box of the first integration in the armed Delete.'
        }, settings)
        await removeChoice(open, 'Atlas picks').check()
        await settings.evaluate(() => { const active = document.activeElement; if (active instanceof HTMLElement) active.blur() })
        check('ticking every integration says the library goes with them', await waitFor(async () => (await libraries.textContent().catch(() => null)) === 'Its libraries go too, since no integration of atlas.example stays: Atlas helper.', 15_000), String(await libraries.textContent().catch(() => null)))
        await scrollTo(settings, 'li.w3s-site.open', 'end')
        await state(check, app, `web3sites-delete-armed-libraries-go-${scheme}`, {
          expected: 'The same armed Delete as before, with both rows "Atlas score (Web3 Score)" and "Atlas picks (catalogue)" now having their boxes filled in the accent colour with a white tick. The red button still reads "Click again to delete". The grey line under the rows now reads "Its libraries go too, since no integration of atlas.example stays: Atlas helper." and fits on one line or wraps whole inside the panel. Nothing moved or overlaps, and no row is lit as if the pointer were on it.',
          action: 'Ticked the box of the second integration too, so no integration of the site stays.'
        }, settings)
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS * 2)

  it(`Settings > Web3sites lists the records of a site this version cannot read on its armed Delete, ticked, and says what each choice does (${scheme})`, async () => {
    const ATLAS = 'https://atlas.example'
    const SHARED = 'https://shared.example'
    const { app, chrome } = await launchShell({
      scheme,
      seedProfile: (dir: string) => {
        seedInstalledIntegrations(dir, ATLAS, [{ type: 'web3-score', id: 'score', name: 'Atlas score', address: 'atlas.eth' }])
        const path = join(dir, 'integrations', 'grants.json')
        const file = JSON.parse(readFileSync(path, 'utf8')) as { grants: unknown[] }
        file.grants.push({ principal: `integration:${SHARED}#far`, origin: ATLAS, declarationId: 'future', type: 'teleport' })
        writeFileSync(path, JSON.stringify(file))
      }
    })
    try {
      await runPhase('visual states of an armed Delete of a site with records this version cannot read', async (check) => {
        await devGrant(app, grantRequest(ATLAS, manifestOf('app.orivon.web3sites-visual.atlas', 'Atlas site')))
        const settings = await openSettings(app, chrome, '/apps')
        const open = await openWeb3site(settings, 'Atlas site')
        await open.locator('.w3s-actions').waitFor()
        await open.locator('.w3s-actions .btn.danger').click()
        await settings.evaluate(() => { const active = document.activeElement; if (active instanceof HTMLElement) active.blur() })
        const kept = open.locator('#w3s-armed-kept')
        check('the armed Delete lists the integration unticked and the records ticked', await waitFor(async () => JSON.stringify(await removeChoices(open)) === JSON.stringify(['Atlas score (Web3 Score)|unticked', '1 record this version of Orivon cannot read (set aside, a copy kept)|ticked']), 15_000), JSON.stringify(await removeChoices(open)))
        check('and says it copies grants.json first, takes back what the integration it holds was given, and that the record names another site too', await waitFor(async () => (await kept.textContent().catch(() => null)) === 'Orivon copies grants.json first, then sets it aside and takes back what the integrations it holds were given (their grants, their use of an Account and the choice to run them for atlas.example). A record kept for this site also names https://shared.example: setting it aside takes it from that site too, and ends what the integrations it holds there were given.', 15_000), String(await kept.textContent().catch(() => null)))
        await scrollTo(settings, 'li.w3s-site.open', 'end')
        await state(check, app, `web3sites-delete-armed-kept-records-${scheme}`, {
          expected: 'orivon://settings/apps with the row "Atlas site" open. Under the grey stored line, the bar of buttons (a solid red button with white text "Click again to delete" on the right), under the bar small red text "Press again to delete. What integrations keep for the site goes with it too, including lasting addresses, which can then never be updated again. The integrations and extensions atlas.example added to your browser stay there unless you tick them:", and under that two rows, each a small square box followed by a name and a grey kind in brackets: "Atlas score (Web3 Score)" with an empty box, and "1 record this version of Orivon cannot read (set aside, a copy kept)" with its box filled in the accent colour with a white tick. Under the rows small grey text, wrapped whole inside the panel, "Orivon copies grants.json first, then sets it aside and takes back what the integrations it holds were given (their grants, their use of an Account and the choice to run them for atlas.example). A record kept for this site also names https://shared.example: setting it aside takes it from that site too, and ends what the integrations it holds there were given." Nothing overlaps or is cut, and no row is lit as if the pointer were on it.',
          action: 'Granted a site a permission with one installed integration and a record in grants.json that this version cannot read and that names a second site, opened its row in Settings and pressed Delete once.'
        }, settings)
        await removeChoice(open, 'cannot read').uncheck()
        await settings.evaluate(() => { const active = document.activeElement; if (active instanceof HTMLElement) active.blur() })
        check('unticking the records says they stay as written', await waitFor(async () => (await kept.textContent().catch(() => null)) === 'It stays as written, and so do the integrations it holds, what they were given, and the libraries and files of atlas.example.', 15_000), String(await kept.textContent().catch(() => null)))
        await scrollTo(settings, 'li.w3s-site.open', 'end')
        await state(check, app, `web3sites-delete-armed-kept-records-unticked-${scheme}`, {
          expected: 'The same armed Delete as before, with both boxes empty. The grey line under the rows now reads "It stays as written, and so do the integrations it holds, what they were given, and the libraries and files of atlas.example." and fits whole inside the panel. The red button still reads "Click again to delete". Nothing moved or overlaps.',
          action: 'Unticked the box of the records this version cannot read.'
        }, settings)
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS * 2)

  it(`Settings > Web3sites asks what to import and before it replaces or gives back anything (${scheme})`, async () => {
    const folder = mkdtempSync(join(tmpdir(), 'orivon-web3sites-import-visual-'))
    const chosen = join(folder, 'lounge-home')
    mkdirSync(join(chosen, 'users'), { recursive: true })
    writeFileSync(join(chosen, 'config.js'), 'module.exports = {}')
    writeFileSync(join(chosen, 'users', 'alice.json'), '{"networks":[]}')
    const exportPath = join(folder, 'import-visual.orivon-site.zip')
    const server = await startAppServer()
    const { app, chrome } = await launchShell({ scheme })
    try {
      await runPhase('visual states of the questions an Import asks', async (check) => {
        await stubNativeDialogs(app)
        await grantApp(app, server.origin, appManifest('import-visual', { fs: { quotaBytes: 1_048_576 } }), [{ capability: 'fs', patterns: [] }])
        const site = await visitInNewTab(app, chrome, `${server.origin}/`)
        await pageCall(server, site.view, async () => {
          await (window as unknown as { orivon: { fs: { writeFile: (p: string, d: Uint8Array) => Promise<void> } } }).orivon.fs.writeFile('kept.txt', new TextEncoder().encode('hello'))
          localStorage.setItem('note', 'stored')
        })
        await closeSiteTab(app, chrome, site.tabId, server.origin)
        const settings = await openSettings(app, chrome, '/apps')
        const row = await openWeb3site(settings, 'Behaviour import-visual')
        await stubNativeDialogs(app, { save: exportPath })
        await exportButton(row).click()
        check('the export the import will read was saved', await waitFor(() => existsSync(exportPath)))
        // The date the question names is fixed so that the picture does not change from day to day.
        const zip = new AdmZip(exportPath)
        const manifest = JSON.parse(zip.readAsText('orivon-export.json')) as Record<string, unknown>
        zip.updateFile('orivon-export.json', Buffer.from(JSON.stringify({ ...manifest, exportedAt: '2026-10-26T12:00:00.000Z' })))
        zip.writeZip(exportPath)
        const bring = importButton(row)
        check('Import is offered and enabled with no tab of the site open', await waitFor(async () => await bring.isEnabled()))

        await bring.click()
        const choice = await waitQuestion(app)
        await choice.waitForSelector('.q:not(.arming)')
        check('the choice offers the export file, the folder and a way out', (await readQuestion(choice)).buttons.join('|') === 'Cancel|Export file...|Folder...')
        await fixPort(settings, choice)
        await state(check, app, `web3sites-import-choice-${scheme}`, {
          expected: 'The Settings page of Web3sites with one row open behind a question panel that floats under the address pill: the title "Import into ..." naming the site, the message "What do you want to import?", a smaller detail that says an export made by Orivon brings back its files, browser storage and permissions and that a folder replaces only its files, and three buttons, from left to right Cancel, Export file... (the filled one) and Folder.... Title, message, detail and all three buttons are whole inside the panel and nothing overlaps.',
          action: 'Granted a loopback site a files permission, wrote a file and local storage, closed its tab, exported it, opened its row in Settings and pressed Import...'
        }, settings)
        await stubNativeDialogs(app, { open: [chosen] })
        await answerQuestion(app, 'Folder...')
        const folderPanel = await waitQuestion(app)
        await folderPanel.waitForSelector('.q:not(.arming)')
        const said = await readQuestion(folderPanel)
        check('the folder question warns, offers Cancel and Replace and says what stays', said.warning && said.buttons.join('|') === 'Cancel|Replace' && said.detail.startsWith('Its browser storage and permissions stay as they are.'), JSON.stringify(said))
        await fixPort(settings, folderPanel)
        await state(check, app, `web3sites-import-folder-replace-${scheme}`, {
          expected: 'The Settings page of Web3sites with one row open behind a question panel that floats under the address pill in the warning style: the title "Replace the files of ..." naming the site, the message "Its files are replaced by the 2 files (34 bytes) in lounge-home.", a smaller detail "Its browser storage and permissions stay as they are. Browser storage from another app, such as a desktop app\'s own database, is not imported.", and two buttons, Cancel and Replace (the filled one). Title, message, detail and both buttons are whole inside the panel and nothing overlaps.',
          action: 'Chose Folder... in the import question and picked a folder.'
        }, settings)
        await answerQuestion(app, 'Cancel')

        await stubNativeDialogs(app, { open: [exportPath] })
        await bring.click()
        await waitQuestion(app)
        await answerQuestion(app, 'Export file...')
        const archivePanel = await waitQuestion(app)
        await archivePanel.waitForSelector('.q:not(.arming)')
        const archiveSaid = await readQuestion(archivePanel)
        check('the export question warns and lists the file, the files and the browser storage', archiveSaid.warning && archiveSaid.detail.includes('Files: 1 (5 bytes)') && archiveSaid.detail.includes('Browser storage: ') && archiveSaid.detail.includes('import-visual.orivon-site.zip'), JSON.stringify(archiveSaid))
        await fixPort(settings, archivePanel)
        await state(check, app, `web3sites-import-replace-${scheme}`, {
          expected: 'The Settings page of Web3sites with one row open behind a question panel in the warning style: the title "Replace what ... keeps?" naming the site, the message "Its files and browser storage are replaced by the ones in this export. What it keeps now is lost.", a smaller detail of four short lines (the file name import-visual.orivon-site.zip, "Files: 1 (5 bytes)", "Browser storage: " with its counts of cookies, databases and items, and "Exported" with a date), and two buttons, Cancel and Replace (the filled one). Every line and both buttons are whole inside the panel and nothing overlaps.',
          action: 'Chose Export file... in the import question and picked the export saved before.'
        }, settings)
        await answerQuestion(app, 'Replace')
        const permissions = await waitQuestion(app)
        await permissions.waitForSelector('.q:not(.arming)')
        const permissionsSaid = await readQuestion(permissions)
        check('the permissions question asks to give back what the site had, one switch for its files permission', permissionsSaid.message.startsWith('Give ') && permissionsSaid.choices.length === 1 && permissionsSaid.buttons.join('|') === 'Not now|Give', JSON.stringify(permissionsSaid))
        await fixPort(settings, permissions)
        await state(check, app, `web3sites-import-permissions-${scheme}`, {
          expected: 'The Settings page of Web3sites with one row open behind a question panel under the address pill: the site named at the top, the message "Give ... what it had?", one row with a files icon, words about keeping files and a switch that is on, and two buttons, Not now and Give (the filled one). The row, its switch and both buttons are whole inside the panel and nothing overlaps.',
          action: 'Answered Replace to the export question of the import.'
        }, settings)
        await answerQuestion(app, 'Give')
        const status = row.locator('.w3s-status').first()
        check('the status line says what came back', await waitFor(async () => (await status.textContent().catch(() => null))?.startsWith('Imported its files, browser storage and 1 permission from import-visual.orivon-site.zip') === true))
        check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
      })
    } finally {
      await closeElectron(app)
      await server.close()
      rmSync(folder, { recursive: true, force: true })
    }
  }, QA_TEST_TIMEOUT_MS * 2)

  it(`Settings > Web3sites looks right with no sites (${scheme})`, async () => {
    const { app, chrome } = await launchShell({ scheme })
    try {
      await runPhase('visual state of Settings > Web3sites with no sites', async (check) => {
        const settings = await openSettings(app, chrome, '/apps')
        await settings.waitForSelector('.w3s-list .empty-state')
        check('both lists say they are empty', await settings.locator('.w3s-list .empty-state').count() === 2 && await settings.locator('li.w3s-site').count() === 0)
        await state(check, app, `web3sites-empty-${scheme}`, {
          expected: 'orivon://settings/apps is open with "Web3sites" selected. Under the intro line, the group "Kept offline" is one framed card titled "Kept on this computer" with the grey line "Their checked files stay here, so they open without the network.", holding a globe icon over the sentence "No Web3site is kept offline yet. A site you allow on its first visit is kept here."; the group "Using permissions" is one framed card titled "Loaded from the network" with the grey line "Sites you let use more than a web page may.", holding a globe icon over "No other Web3site uses permissions." and, under that in the same card, the row "Identity key" with its help text; the heading "Extensions" follows. The empty line has no frame of its own inside its card, no row is drawn, and no grey loading bars are left.',
          action: 'Opened orivon://settings/apps on a fresh profile.'
        }, settings)
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)
}
