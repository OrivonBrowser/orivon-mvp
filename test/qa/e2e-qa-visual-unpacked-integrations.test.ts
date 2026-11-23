// Visual QA of the Unpacked view of orivon://settings/integrations and of its switch in Settings > Developer, in light and in dark, in a wide window, audited, compared with a machine-local
// pixel baseline and written to qa-artifacts/latest/states/ for a reader (npm run qa:report lists them): the view with the switch off, the view with it on and two folders (one loaded, one
// refused by a reload), and the Developer section with its new row. The folders stand at paths that do not change between runs, so the path, the host, the bundle hash and the provider id a
// card prints are the same in every picture.
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.
import { existsSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { runPhase } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { captureState, checkState, prepareWindow, type Check, type StateSpec } from '../support/qa-visual.js'
import { answerQuestion, noNativeDialogs, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { redraw } from '../support/integrations-page-support.js'
import { addButton, cardButton, cardOf, headerSwitch, nodeFiles, openUnpacked, siteFolder, turnSwitch } from '../support/unpacked-support.js'

const requested = (process.env['ORIVON_QA_SCHEMES'] ?? 'light,dark').split(',').map((s) => s.trim())
const SCHEMES = requested.filter((s): s is 'light' | 'dark' => s === 'light' || s === 'dark')
if (SCHEMES.length === 0 || SCHEMES.length !== requested.length) {
  throw new Error(`ORIVON_QA_SCHEMES must list "light" and/or "dark", comma-separated; got "${process.env['ORIVON_QA_SCHEMES'] ?? ''}"`)
}

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

const WIDE = { width: 1280, height: 800 }
/** Under the system's own temp root, like `systemTempFolder`, so the paths the cards print do not depend on where a launcher points TMPDIR; one run at a time uses it. */
const ROOT = join(process.platform !== 'win32' && existsSync('/tmp') ? '/tmp' : tmpdir(), 'orivon-qa-unpacked')

async function state (check: Check, app: ElectronApplication, name: string, spec: StateSpec): Promise<void> {
  await prepareWindow(app, WIDE)
  checkState(check, await captureState(app, name, spec))
}

/** Adds the folder at `path` as a person does: the picker answers it, the question is answered Add to browser, and the card appears. */
async function addFolder (app: ElectronApplication, page: Page, path: string, name: string): Promise<void> {
  await stubNativeDialogs(app, { open: [path] })
  await addButton(page).click()
  const question = await waitQuestion(app, 90_000)
  await question.waitForSelector('.q:not(.arming)')
  await answerQuestion(app, 'Add to browser')
  expect(await waitFor(async () => await cardOf(page, name).count() === 1, 60_000)).toBe(true)
}

for (const scheme of SCHEMES) {
  it(`the Unpacked view with its switch off is the switch and its words alone (${scheme})`, async () => {
    const { app, chrome } = await launchShell({ scheme })
    try {
      await runPhase('visual state of the Unpacked view, off', async (check) => {
        const page = await openUnpacked(app, chrome)
        check('the switch is off and no Add folder button or card is drawn', !(await headerSwitch(page).isChecked()) && await addButton(page).count() === 0 && await page.locator('.unpacked-card').count() === 0)
        await page.mouse.move(1270, 20)
        await state(check, app, `unpacked-view-off-${scheme}`, {
          expected: 'orivon://settings/integrations/unpacked is open in a 1280 by 800 window; the address reads so. In the Settings sidebar the one line "Integrations" is highlighted with a small orange dot at its right end. The pane shows the heading "Integrations" with its grey line and the button "Add from a site..." at the right, under them a small accent-coloured link "Integrations" with a chevron pointing left, then the title "Unpacked" and one bordered panel across the pane: at its left the bold words "Unpacked integrations" over the grey sentence "Load a folder on this computer as an integration, through the normal install. For developers: what runs is the copy taken when the folder is loaded, never the live folder." and at its right a switch that is off (a grey track with the knob at the left). Nothing else is under the panel: no button "Add folder...", no card, no empty-state sentence. Nothing overlaps or is cut.',
          action: 'Opened orivon://settings/integrations/unpacked on a fresh profile, where the switch is off.'
        })
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)

  it(`the Unpacked view with its switch on draws a loaded folder and a refused one (${scheme})`, async () => {
    rmSync(ROOT, { recursive: true, force: true })
    const loaded = siteFolder('names-site', nodeFiles(), join(ROOT, 'loaded'))
    const brokenFiles = nodeFiles({ appId: 'eth.broken-node.example' })
    const broken = siteFolder('broken-site', brokenFiles, join(ROOT, 'refused'))
    const { app, chrome } = await launchShell({ scheme })
    try {
      await runPhase('visual state of the Unpacked view, on', async (check) => {
        await turnSwitch(app, chrome, true)
        const page = await openUnpacked(app, chrome)
        check('with the switch on and no folder the view offers Add folder and says there is none', await waitFor(async () => await addButton(page).isVisible() && await page.locator('.unpacked-empty').count() === 1))
        await addFolder(app, page, loaded.path, 'names-site')
        await addFolder(app, page, broken.path, 'broken-site')
        // The second folder loses the page its manifest lists, so a Reload is refused: the card says why and offers the report.
        broken.put(Object.fromEntries(Object.entries(brokenFiles).filter(([file]) => file !== 'index.html')))
        await cardButton(cardOf(page, 'broken-site'), 'Reload').click()
        check('the broken folder\'s card says why it was refused', await waitFor(async () => ((await cardOf(page, 'broken-site').locator('.card-words').textContent().catch(() => null)) ?? '').startsWith('Orivon cannot')))
        // Drawn again as a new document: the refusal's banner is gone and the card keeps saying why, since main remembers the last try.
        await redraw(page)
        check('the broken folder\'s card still says why, and offers the report', await waitFor(async () => ((await cardOf(page, 'broken-site').locator('.card-words').textContent().catch(() => null)) ?? '').startsWith('Orivon cannot') && await cardButton(cardOf(page, 'broken-site'), 'Report this problem').count() === 1))
        check('the loaded folder\'s card says it is loaded', await waitFor(async () => ((await cardOf(page, 'names-site').locator('.card-words').textContent().catch(() => null)) ?? '') === 'Loaded 1 integration'))
        await page.evaluate(() => { const column = document.querySelector('.content'); column?.scrollTo(0, column.scrollHeight) })
        await page.mouse.move(1270, 20)
        await state(check, app, `unpacked-view-on-${scheme}`, {
          expected: 'orivon://settings/integrations/unpacked is open in a 1280 by 800 window, and its pane is scrolled to its end, so the heading "Integrations" with its grey line is above the window and only the lower half of the link "Integrations", with its chevron, shows under the toolbar. No error banner is shown. The title "Unpacked" is near the top, with the same bordered panel as with the switch off, now with its switch on (an accent-coloured track with the knob at the right); under it the button "Add folder..." at the left. Below, two bordered cards in one column, one under the other. The first card is titled "Chain node", the name of the integration the folder holds, and has the grey lines "Unpacked · /tmp/orivon-qa-unpacked/loaded/names-site", "Bundle sha256:" followed by sixty-four hex digits, "Host names-site-" and eight hex digits ".unpacked.invalid" with a grey hint after it, then one line with the provider id "integration:" and the same digits, "#node"; then a green dot and "Loaded 1 integration", and a row of four small buttons: Reload, Remove (in red), Show folder and Copy log. The second card is titled "Chain node" too (its folder holds the same integration under another package name), has the same kinds of lines for its own path, and its state line has a red dot and the words "Orivon cannot read this folder: the manifest lists index.html, which the files do not hold." and a row of buttons Reload, Remove, Show folder, Copy log and Report this problem. No button is disabled or lit as if the pointer were on it, and nothing overlaps or is cut.',
          action: 'Turned the switch on in Settings, Developer, added the folders names-site and broken-site through the picker and the install question, took the page index.html from broken-site, pressed its Reload and drew the page again.'
        })
        check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
      })
    } finally {
      await closeElectron(app)
      loaded.dispose()
      broken.dispose()
      rmSync(ROOT, { recursive: true, force: true })
    }
  }, QA_TEST_TIMEOUT_MS * 4)

  it(`Settings, Developer lists the switch for unpacked integrations beside the other developer rows (${scheme})`, async () => {
    const { app, chrome } = await launchShell({ scheme })
    try {
      await runPhase('visual state of Settings, Developer', async (check) => {
        const settings = await turnSwitch(app, chrome, true)
        check('the row is labelled and its switch is on', ((await settings.locator('#row-developer-unpacked').innerText()).includes('Unpacked integrations')) && await settings.locator('#row-developer-unpacked input[type=checkbox]').isChecked())
        await settings.locator('#row-developer-unpacked').scrollIntoViewIfNeeded()
        await settings.mouse.move(1270, 20)
        await state(check, app, `settings-developer-unpacked-${scheme}`, {
          expected: 'orivon://settings/developer is open in a 1280 by 800 window; the address reads so. In the Settings sidebar the line "Developer" is highlighted. The pane titled "Developer" lists its rows one under another, each with its label at the left and its control at the right: "Developer tools" with its help and a switch that is on, "Where they open" with the choice "Beside the page", "Ethereum test networks in the wallet (Sepolia, Hoodi)" with its long grey help and a switch that is off, then the new row "Unpacked integrations", followed by a small "Changed" chip, with the grey help "Load an integration from a folder on this computer, through the normal install. For developers." and at its right a switch that is on (an accent-coloured track with the knob at the right) and the link "Reset", then "Developer mode" with its help and the word "Off" at the right. The rows share the same left and right edges; nothing overlaps or is cut.',
          action: 'Opened orivon://settings/developer and turned the switch of the row "Unpacked integrations" on.'
        })
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS * 2)
}
