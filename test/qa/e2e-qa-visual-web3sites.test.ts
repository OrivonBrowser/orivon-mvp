// Visual QA of Settings > Web3sites: both lists filled, one row open, its data exported, and both lists empty, each in light and in dark,
// audited, compared with a machine-local pixel baseline and written to qa-artifacts/latest/states/ for a reader
// (npm run qa:report lists them). The sites kept offline are published to the fixture gateway and allowed on their
// first visit; the sites using permissions are made with the test seam's grant.
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { appManifest, grantApp, startAppServer } from '../app-behaviours/app-behaviour-support.js'
import { runPhase } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { answerQuestion, noNativeDialogs, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { captureState, checkState, prepareWindow, type Check, type StateSpec } from '../support/qa-visual.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { closeSiteTab, exportButton, importButton, visitInNewTab } from '../support/web3site-data-support.js'
import { openWeb3site } from '../support/web3sites-support.js'
import { devGrant, gatewayEnv, grantRequest, keepOffline, keptSiteFiles, manifestOf, openSettings, startVerifierHost } from '../support/web3sites-kept-support.js'
import { startFixtureGateway } from '../apps/ipfs-gateway/gateway.mjs'
import { withDeclaredTree } from '../web3/first-visit-support.js'

const requested = (process.env['ORIVON_QA_SCHEMES'] ?? 'light,dark').split(',').map((s) => s.trim())
const SCHEMES = requested.filter((s): s is 'light' | 'dark' => s === 'light' || s === 'dark')
if (SCHEMES.length === 0 || SCHEMES.length !== requested.length) {
  throw new Error(`ORIVON_QA_SCHEMES must list "light" and/or "dark", comma-separated; got "${process.env['ORIVON_QA_SCHEMES'] ?? ''}"`)
}

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

/** The port of a loopback site changes with every run and would change the pixels: every page that shows one is shown with the same port. */
async function fixPort (...pages: Page[]): Promise<void> {
  for (const page of pages) {
    await page.evaluate(() => {
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
      for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) node.textContent = (node.textContent ?? '').replace(/127\.0\.0\.1:\d{4,5}/g, '127.0.0.1:47000')
    })
  }
}

/** The page draws its rows again when a list changes, which replaces the element a locator names half way through a scroll; scrolling inside the page meets no replaced element. */
async function scrollTo (settings: Page, selector: string): Promise<void> {
  await settings.evaluate((css) => { document.querySelector(css)?.scrollIntoView({ block: 'nearest' }) }, selector)
}

/** A row under the pointer is drawn lighter, so the pointer is left in the empty margin of the page and no row wears that look. */
async function state (check: Check, app: ElectronApplication, name: string, spec: StateSpec, settings?: Page): Promise<void> {
  await prepareWindow(app)
  if (settings !== undefined) await settings.mouse.move(1180, 300)
  checkState(check, await captureState(app, name, spec))
}

for (const scheme of SCHEMES) {
  it(`Settings > Web3sites looks right with both lists filled, and with a row open (${scheme})`, async () => {
    const gateway = await startFixtureGateway({
      alpha: await withDeclaredTree(keptSiteFiles('web3sites.visual.alpha', 'Kept alpha site', '1.0.0')),
      bare: await withDeclaredTree(keptSiteFiles('web3sites.visual.bare', 'Kept bare site', '2.1.0'))
    })
    const exportFolder = mkdtempSync(join(tmpdir(), 'orivon-web3sites-visual-'))
    const exportPath = join(exportFolder, 'web3sites-export-visual.orivon-site.zip')
    const { app, chrome } = await launchShell({ scheme, env: gatewayEnv(gateway.url) })
    try {
      await runPhase('visual states of Settings > Web3sites with sites', async (check) => {
        const userData = await startVerifierHost(app)
        check('the shell has its windows', await waitFor(() => app.windows().length >= 2))
        for (const key of ['alpha', 'bare']) await keepOffline(app, chrome, userData, gateway.roots[key] as string)
        await devGrant(app, grantRequest('http://127.0.0.1:47621', manifestOf('app.orivon.web3sites-visual.first', 'Permissions first site')))
        await devGrant(app, grantRequest('http://127.0.0.1:47622', manifestOf('app.orivon.web3sites-visual.second', 'A second site that names itself with many more words than a row has room for, and then goes on to say a great deal more about itself than anyone will ever read')))
        const settings = await openSettings(app, chrome, '/apps')
        await settings.waitForSelector('.w3s-list[data-list="permissions"] li.w3s-site')
        const bare = await openWeb3site(settings, 'Kept bare site')
        await bare.locator('.perm[data-capability="fs"] .switch').click()
        await bare.locator('.w3s-toggle').click()
        check('the bare site shows No permissions', await waitFor(async () => (await settings.locator('li.w3s-site', { hasText: 'Kept bare site' }).locator('.w3s-summary').textContent()) === 'Version 2.1.0 · No permissions'))
        check('both lists are filled: two sites kept offline and two using permissions, all closed', await settings.locator('.w3s-list[data-list="kept"] li.w3s-site').count() === 2 && await settings.locator('.w3s-list[data-list="permissions"] li.w3s-site').count() === 2 && await settings.locator('.w3s-panel').count() === 0)
        await state(check, app, `web3sites-groups-${scheme}`, {
          expected: 'orivon://settings/apps is open with "Web3sites" selected in the navigation. Under the intro line there are two groups. "Kept offline" holds two rows, "Kept alpha site" and "Kept bare site", each with a round coloured letter mark, the name over its address in smaller grey text, and on the right the grey summary, "Version 1.0.0 · 1 permission" and "Version 2.1.0 · No permissions", then a chevron pointing right. "Using permissions" holds two rows with the same parts, "A second site that names itself ..." (its long name cut with an ellipsis, and the summary "1 permission" beside it whole and against the chevron, with the address under the name whole) and "Permissions first site". Rows are in name order inside each group, all closed, aligned on the same left and right edges. No row is lit as if the pointer were on it. Nothing overlaps and nothing is cut except the one long name.',
          action: 'Kept two Web3sites offline through their first visit, switched the permission of one off, granted two loopback sites a permission, and opened orivon://settings/apps.'
        }, settings)
        const open = await openWeb3site(settings, 'Permissions first site')
        await open.locator('.w3s-panel').waitFor()
        await settings.evaluate(() => { const active = document.activeElement; if (active instanceof HTMLElement) active.blur() })
        await scrollTo(settings, 'li.w3s-site.open')
        check('one row is open, with its panel', await settings.locator('.w3s-panel').count() === 1 && await open.locator('.w3s-toggle').getAttribute('aria-expanded') === 'true')
        await state(check, app, `web3sites-row-open-${scheme}`, {
          expected: 'The same page with the row "Permissions first site" open: its chevron points down and under the row, indented past the mark, a "Permissions" heading with one line in orange, a globe icon and "Connect to 127.0.0.1", and a switch on its right that is on, then a "Tunnel for this site" label with a short grey sentence and a drop-down on the right, then the grey line "Keeps 0 bytes of files.", then a bar with four buttons level with each other: on the left "Open folder" with a folder icon, drawn dimmed, "Export..." with a download arrow icon beside it, an ordinary button, and "Import folder..." with an arrow-into-a-tray icon, drawn dimmed, and on the right "Delete..." with a trash icon in red text on a red-edged button. The other three rows stay closed and none is lit as if the pointer were on it. The panel is inside the page, its switch and drop-down are fully visible and nothing overlaps.',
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
          expected: 'The same row still open, and under the bar of four buttons ("Open folder" dimmed, "Export...", "Import folder..." dimmed and the red "Delete...") one grey line of small text that reads "Exported to web3sites-export-visual.orivon-site.zip: its files, browser storage and permissions." It sits whole inside the panel, wraps inside it if it is long, and does not overlap the buttons above it. No row is lit as if the pointer were on it.',
          action: 'Pressed Export in the open row and saved to a file.'
        }, settings)
        const delete_ = open.locator('.w3s-actions .btn.danger')
        await delete_.click()
        await settings.evaluate(() => { const active = document.activeElement; if (active instanceof HTMLElement) active.blur() })
        check('Delete is armed and says so', await waitFor(async () => (await delete_.textContent()) === 'Click again to delete'))
        await state(check, app, `web3sites-delete-armed-${scheme}`, {
          expected: 'The same row still open, and under the grey "Keeps 0 bytes of files." line a bar of four buttons: on the left "Open folder" with a folder icon, drawn dimmed because this site keeps no files, "Export..." with a download arrow icon beside it and "Import folder..." dimmed like the folder button, and on the right a solid red button with white text "Click again to delete", no icon. The red button is fully visible inside the panel, level with the folder button, nothing overlaps and no row is lit as if the pointer were on it.',
          action: 'Pressed Delete once in the open row, which arms it.'
        }, settings)
      })
    } finally {
      await closeElectron(app)
      await gateway.close()
      rmSync(exportFolder, { recursive: true, force: true })
    }
  }, QA_TEST_TIMEOUT_MS * 3)

  it(`Settings > Web3sites asks before a folder replaces a site's files (${scheme})`, async () => {
    const folder = mkdtempSync(join(tmpdir(), 'orivon-web3sites-import-visual-'))
    const chosen = join(folder, 'lounge-home')
    mkdirSync(join(chosen, 'users'), { recursive: true })
    writeFileSync(join(chosen, 'config.js'), 'module.exports = {}')
    writeFileSync(join(chosen, 'users', 'alice.json'), '{"networks":[]}')
    const server = await startAppServer()
    const { app, chrome } = await launchShell({ scheme })
    try {
      await runPhase('visual state of the question an Import folder asks', async (check) => {
        await stubNativeDialogs(app, { open: [chosen] })
        await grantApp(app, server.origin, appManifest('import-visual', { fs: { quotaBytes: 1_048_576 } }), [{ capability: 'fs', patterns: [] }])
        const site = await visitInNewTab(app, chrome, `${server.origin}/`)
        await closeSiteTab(app, chrome, site.tabId, server.origin)
        const settings = await openSettings(app, chrome, '/apps')
        const row = await openWeb3site(settings, 'Behaviour import-visual')
        const bring = importButton(row)
        check('Import folder is offered and enabled with no tab of the site open', await waitFor(async () => await bring.isEnabled()))
        await bring.click()
        const panel = await waitQuestion(app)
        await panel.waitForSelector('.q:not(.arming)')
        const said = await readQuestion(panel)
        check('the question warns, offers Cancel and Replace and says what stays', said.warning && said.buttons.join('|') === 'Cancel|Replace' && said.detail.startsWith('Its browser storage and permissions stay as they are.'), JSON.stringify(said))
        await fixPort(settings, panel)
        await state(check, app, `web3sites-import-folder-replace-${scheme}`, {
          expected: 'The Settings page of Web3sites with one row open behind a question panel that floats under the address pill in the warning style: the title "Replace the files of ..." naming the site, the message "Its files are replaced by the 2 files (34 bytes) in lounge-home.", a smaller detail "Its browser storage and permissions stay as they are. Browser storage from another app, such as a desktop app\'s own database, is not imported.", and two buttons, Cancel and Replace (Cancel on the left, Replace the filled one). Title, message, detail and both buttons are whole inside the panel and nothing overlaps.',
          action: 'Granted a loopback site a files permission, closed its tab, opened its row in Settings, pressed Import folder... and chose a folder.'
        }, settings)
        await answerQuestion(app, 'Cancel')
        check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
      })
    } finally {
      await closeElectron(app)
      await server.close()
      rmSync(folder, { recursive: true, force: true })
    }
  }, QA_TEST_TIMEOUT_MS)

  it(`Settings > Web3sites looks right with no sites (${scheme})`, async () => {
    const { app, chrome } = await launchShell({ scheme })
    try {
      await runPhase('visual state of Settings > Web3sites with no sites', async (check) => {
        const settings = await openSettings(app, chrome, '/apps')
        await settings.waitForSelector('.w3s-list .empty-state')
        check('both lists say they are empty', await settings.locator('.w3s-list .empty-state').count() === 2 && await settings.locator('li.w3s-site').count() === 0)
        await state(check, app, `web3sites-empty-${scheme}`, {
          expected: 'orivon://settings/apps is open with "Web3sites" selected. Under the intro line, the group "Kept offline" shows a globe icon over the sentence "No Web3site is kept offline yet. A site you allow on its first visit is kept here.", and the group "Using permissions" shows a globe icon over "No other Web3site uses permissions.". Neither group has a frame around its empty line, no row is drawn, and no grey loading bars are left.',
          action: 'Opened orivon://settings/apps on a fresh profile.'
        }, settings)
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)
}
