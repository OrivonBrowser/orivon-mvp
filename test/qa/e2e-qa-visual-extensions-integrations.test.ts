// Visual QA of an extension in Orivon, in light and in dark, audited, compared with a machine-local pixel baseline and written to
// qa-artifacts/latest/states/ for a reader (npm run qa:report lists them): the list of the Extensions type of orivon://settings/integrations
// with an extension's three chips, the "Site access" card on the details page of an
// extension under it, with the extension reaching all sites and with it limited to the sites in a list (the
// content-marker fixture, seeded the way a saved registry replays at start), and the question that installing an extension asks,
// for an extension that reaches all sites and for one that reaches a list of sites.
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { runPhase } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { captureState, checkState, prepareWindow, type Check, type Rect, type StateSpec } from '../support/qa-visual.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { answerQuestion, noNativeDialogs, panelFits, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { FIXTURES_DIR, seedFixture } from '../support/extensions-fixtures.js'
import { openExtensionsPage, waitRecovered } from '../extensions/extensions-e2e-helpers.js'

/** The address field's text: it names the extension by an id that changes on every run, and it is centred, so the whole field is left out. */
const ADDRESS: Rect = { x: 215, y: 44, width: 880, height: 26 }

const requested = (process.env['ORIVON_QA_SCHEMES'] ?? 'light,dark').split(',').map((s) => s.trim())
const SCHEMES = requested.filter((s): s is 'light' | 'dark' => s === 'light' || s === 'dark')
if (SCHEMES.length === 0 || SCHEMES.length !== requested.length) {
  throw new Error(`ORIVON_QA_SCHEMES must list "light" and/or "dark", comma-separated; got "${process.env['ORIVON_QA_SCHEMES'] ?? ''}"`)
}

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

async function state (check: Check, app: ElectronApplication, name: string, spec: StateSpec): Promise<void> {
  await prepareWindow(app)
  checkState(check, await captureState(app, name, spec))
}

async function openDetails (app: ElectronApplication, chrome: Page, id: string): Promise<Page> {
  const page = await openExtensionsPage(app, `/details?id=${id}`, chrome)
  await page.waitForSelector('#section-site-access .segmented')
  return page
}

/** Leaves out the About card, which carries the extension's id and the folder it was loaded from: both change on every run, and shows the pane from its end, so the cards under the head (the head leaves the window above them) stand in the picture. */
async function showCard (page: Page, check: Check): Promise<void> {
  await page.addStyleTag({ content: '#section-about { display: none; }' })
  await page.evaluate(() => { const column = document.querySelector('.content'); column?.scrollTo(0, column.scrollHeight) })
  check('the Private windows card is inside the window', await page.locator('#section-private-windows').evaluate((card) => { const box = card.getBoundingClientRect(); return box.top >= 0 && box.bottom <= window.innerHeight }))
  await page.mouse.move(1230, 420)
}

for (const scheme of SCHEMES) {
  it(`the site access card of an extension draws the choice for all sites and for a list of sites (${scheme})`, async () => {
    let id = ''
    const { app, chrome } = await launchShell({ scheme, sandbox: true, seedProfile: (dir: string) => { id = seedFixture(dir, 'content-marker') } })
    try {
      await waitFor(async () => (await app.evaluate(({ session }) => session.defaultSession.extensions.getAllExtensions().length)) === 1)
      await waitRecovered(app)
      await runPhase('visual state of the site access card', async (check) => {
        const page = await openDetails(app, chrome, id)
        const pressed = async (): Promise<string[]> => await page.locator('#section-site-access .segmented button[aria-pressed="true"]').allTextContents()
        check('the card offers all sites and the list, and no choice on click', (await page.locator('#section-site-access .segmented button').allTextContents()).join('|') === 'All sites|Only these sites')
        check('all sites is the chosen one', (await pressed()).join('|') === 'All sites', (await pressed()).join('|'))
        check('no list is drawn for all sites', await page.locator('#section-site-access .site-editor').count() === 0)
        await showCard(page, check)
        await state(check, app, `extension-site-access-all-${scheme}`, {
          expected: 'The Extensions type of orivon://settings/integrations is open on the details page of "Orivon E2E Content Marker", scrolled to the end of the page, so the heading "Integrations", the link "Integrations" and the title "Extensions" are above the window. The Settings sidebar shows its one line "Integrations" marked, with a small orange dot at its right end. At the top of the pane stand the two tabs "My extensions" (underlined) and "Keyboard shortcuts", then a link "All extensions", the tile, the name and "Version 1.0.0" of the extension with its one-line description, and its on and off switch with Remove at the right. Under them a card "Permissions and uses" with the dim words "Codes it uses, what uses it, updates and health" and a link "Open its Integrations page", then a card titled "Site access" (the About card is hidden for this capture, since its id and folder change on every run). Inside it a two-part switch reads "All sites" (chosen: tinted, bold) and "Only these sites"; under it a dim line "The extension can read and change every site it asks for." and, last, a dim line "Changing this reloads the extension.". Below it a card "Private windows" with its switch "Run in private windows", which is off, and under it one dim paragraph of three sentences, wrapped on two lines and whole, with room under the card. Nothing overlaps or is cut at a side, and the dim text is readable in this colour scheme.',
          action: 'Seeded the content-marker extension, which asks for every site, opened its details page and left out the About card.',
          ignore: [ADDRESS]
        })

        await page.locator('#section-site-access .segmented button', { hasText: 'Only these sites' }).click()
        await page.waitForSelector('#section-site-access .site-editor')
        check('only these sites is the chosen one', (await pressed()).join('|') === 'Only these sites', (await pressed()).join('|'))
        check('an empty list says the extension reaches no page', (await page.locator('#section-site-access .site-editor .grant-empty').textContent())?.includes('cannot read or change any page') === true)
        await page.locator('#section-site-access input[aria-label="Add a site"]').fill('example.com')
        await page.locator('#section-site-access .site-add button[type="submit"]').click()
        await page.waitForSelector('#section-site-access .site-list .grant-row')
        await page.locator('#section-site-access input[aria-label="Add a site"]').fill('*.news.example.org')
        await page.locator('#section-site-access .site-add button[type="submit"]').click()
        await waitFor(async () => await page.locator('#section-site-access .site-list .grant-row').count() === 2)
        check('the list reads the two sites in words', (await page.locator('#section-site-access .grant-words').allTextContents()).join('|') === 'example.com|news.example.org and its subdomains', (await page.locator('#section-site-access .grant-words').allTextContents()).join('|'))
        await page.locator('#section-site-access input[aria-label="Add a site"]').fill('not a site')
        await page.locator('#section-site-access .site-add button[type="submit"]').click()
        await page.waitForSelector('#section-site-access .site-access-problem:not(:empty)')
        check('a site that is no site is refused in words under the field', (await page.locator('#section-site-access .site-access-problem').textContent())?.includes('is not a site') === true)
        await showCard(page, check)
        await state(check, app, `extension-site-access-sites-${scheme}`, {
          expected: 'The same details page, scrolled to the end of the page and with the About card left out: the head is above the window, and the card "Permissions and uses" stands at the top of the pane with its top edge cut by it. Under that card the "Site access" card, now with "Only these sites" chosen (tinted, bold) and "All sites" plain. Under the switch the dim line "The extension can read and change only the sites below, and no other." Then one boxed list of two rows, "example.com" and "news.example.org and its subdomains", each with a small button "Remove" at its right end. Under the list a wide text field holding the words "not a site" with a button "Add a site" at its right, and under the field a line of red text (pale red in the dark scheme) reading `"not a site" is not a site. Use a name such as example.com.`. Last, the dim line "Changing this reloads the extension.", and, under the card, the "Private windows" card with its switch "Run in private windows", which is off, and under it one dim paragraph of three sentences, wrapped on two lines and whole, with room under the card. Nothing overlaps or is cut at a side, and the dim text is readable in this colour scheme.',
          action: 'Chose Only these sites, added example.com and *.news.example.org, then typed a text that is no site and pressed Add a site.',
          ignore: [ADDRESS]
        })
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)
}

for (const scheme of SCHEMES) {
  it(`the Extensions type of the Integrations page draws the list with an extension's three chips, and its details (${scheme})`, async () => {
    let id = ''
    const { app, chrome } = await launchShell({ scheme, sandbox: true, seedProfile: (dir: string) => { id = seedFixture(dir, 'content-marker') } })
    try {
      await waitFor(async () => (await app.evaluate(({ session }) => session.defaultSession.extensions.getAllExtensions().length)) === 1)
      await waitRecovered(app)
      await runPhase('visual states of the Extensions type in Integrations', async (check) => {
        const page = await openExtensionsPage(app, '/', chrome)
        await page.waitForSelector('.ext-card .ext-chips')
        const chips = await page.locator('.ext-card:has-text("Orivon E2E Content Marker") .ext-chip').allTextContents()
        check('the card carries where it came from, how far it reaches and that it is not judged', chips.join('|') === 'Unpacked|All sites|Not judged', chips.join('|'))
        check('reaching all sites is drawn in the danger tone', await page.locator('.ext-card:has-text("Orivon E2E Content Marker") .ext-chip.danger').textContent() === 'All sites')
        check('Settings marks its Integrations line and the link back to the index stands over the title', (await page.locator('.nav-item.current .nav-label').textContent()) === 'Integrations' && await page.locator('.integrations-body .back-link').isVisible())
        await page.mouse.move(1230, 420)
        await state(check, app, `extensions-in-integrations-list-${scheme}`, {
          expected: 'The Integrations page on its Extensions type. In the Settings sidebar the one line "Integrations", tinted and bold, with a small orange dot at its right end and no line nested under it. In the content a small link "Integrations" with a chevron pointing left and "/ Extensions" after it, then the title "EXTENSIONS" with a round count "1" and a puzzle-piece tile, the button "Add from a site..." at the right edge, the line "Extensions add features to the pages you visit. Every one that is on runs.", the tabs "My extensions" (underlined) and "Keyboard shortcuts", then a "Developer mode" switch at the left and a filled "Install from file" button at the right. Then one card: "Orivon E2E Content Marker" with a letter tile "O", its version and, after it, one small grey "Web?" mark (a small round grey dot before the word, no chip and no "!") and then three small chips "Unpacked" (grey), "All sites" (red) and "Not judged" (grey), a grey description line and a link "Details" under its name, its on switch and Remove at the right. No other card follows: there is no built-in "uBlock Origin" card, and the rest of the pane is empty. Nothing overlaps or is cut at a side, and the chips and dim text are readable in this colour scheme.',
          action: 'Seeded the content-marker extension, which asks for every site, and opened the Extensions type.'
        })

        await page.locator('.ext-card:has-text("Orivon E2E Content Marker") a.link-btn', { hasText: 'Details' }).click()
        await page.waitForSelector('#section-site-access .segmented')
        await showCard(page, check)
        check('the details address is a place under the type', page.url() === `orivon://settings/integrations/type/extension/details?id=${id}`, page.url())
        await state(check, app, `extensions-in-integrations-details-${scheme}`, {
          expected: 'The Integrations section of Settings with its line marked in the sidebar and a small orange dot at its right end. The page is scrolled to its end, so the link "Integrations" and the title "Extensions" are above the window. In the content the two tabs stand at the top of the pane with their line, then a link "All extensions", the tile, name "Orivon E2E Content Marker" and "Version 1.0.0" of the extension, and its on switch with Remove at the right. Under them the cards "Permissions and uses", "Site access" (the About card is hidden for this capture, since its id and folder change on every run) and "Private windows", with room under the last. Nothing overlaps or is cut at a side, and the dim text is readable in this colour scheme.',
          action: 'Pressed Details on the card of the content-marker extension and left out the About card.',
          ignore: [ADDRESS]
        })
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)
}

/** Starts the install of a fixture folder the way "Load extension" does; the question is the person's to answer. */
function startInstall (app: ElectronApplication, fixture: string): Promise<{ installed: boolean }> {
  return app.evaluate(async (_electron, dir: string) => {
    const hook = (globalThis as unknown as { __orivonDevExtensionsInstall?: { installFromFolder: (dir: string) => Promise<{ installed: boolean }> } }).__orivonDevExtensionsInstall
    if (hook === undefined) throw new Error('the install test hook is not installed: build with scripts/build/build-e2e.mjs')
    return await hook.installFromFolder(dir)
  }, join(FIXTURES_DIR, fixture))
}

for (const scheme of SCHEMES) {
  it(`the question an extension install asks draws a red row and a double press for all sites, and an amber row and one press for a list of sites (${scheme})`, async () => {
    const { app } = await launchShell({ scheme, sandbox: true })
    try {
      await stubNativeDialogs(app)
      await runPhase('visual states of the extension install question', async (check) => {
        const allSites = startInstall(app, 'all-sites')
        const red = await waitQuestion(app)
        await red.waitForSelector('.q:not(.arming)')
        const redSaid = await readQuestion(red)
        check('the host row is high and red, the standard it uses is listed, and the copy is not judged', redSaid.risks[0] === 'High' && redSaid.choices[0] === 'Read and change all your data on all websites' && redSaid.choices[1]?.startsWith('Uses from your browser: ') === true && redSaid.facts.join('|') === 'Web3 Score: not judged', JSON.stringify(redSaid))
        check('the button that adds the extension says it needs two presses', redSaid.doubleNote.startsWith('Press Add extension twice'), redSaid.doubleNote)
        const redFit = await panelFits(red)
        check('the card sits inside its view, uncut and unscrolled', redFit.fits, redFit.detail)
        await state(check, app, `extension-install-all-sites-${scheme}`, {
          expected: 'A question panel floats under the address pill, its top edge crossing into the toolbar, in the warning style. Its title is "Load \u201cOrivon E2E All Sites\u201d?", under it the description "Reads and changes every site, and uses one standard." in bold orange-red, and the small line "Web3 Score: not judged". Then two rows without switches, both showing without a scrollbar. The first row has a round icon, the words "Read and change all your data on all websites" and, at its right end, a rounded chip "High" in red text on pale red. The second row has a round icon, the words "Uses from your browser: Ethereum network (read)", a small grey code "ETH_NET_0_1_READONLY" under them and a dim line that begins "Answered by" and names who answers it; its chip is grey "Low". Under the rows a dim paragraph beginning "It also runs on sites opened from a Web3 name or network". A bold red line just above the buttons reads "Press Add extension twice: a high-risk row is on." with the buttons Cancel as plain text and Add extension filled. Nothing overlaps or is cut, and the chips and dim text are readable in this colour scheme.',
          action: 'Started the install of the all-sites fixture, which asks for all sites and one standard, and waited out the guard.',
          ignore: [ADDRESS]
        })
        await answerQuestion(app, 'Cancel')
        expect((await allSites).installed).toBe(false)

        const siteList = startInstall(app, 'site-list')
        const amber = await waitQuestion(app)
        await amber.waitForSelector('.q:not(.arming)')
        const amberSaid = await readQuestion(amber)
        check('the host row is medium and amber, names the three sites, and needs no double press', amberSaid.risks[0] === 'Medium' && amberSaid.choices.join('|') === 'Read and change your data on 3 sites: a.example, b.example, c.example' && amberSaid.doubleNote === '' && amberSaid.facts.join('|') === 'Web3 Score: not judged', JSON.stringify(amberSaid))
        await state(check, app, `extension-install-site-list-${scheme}`, {
          expected: 'The same panel, now not in the warning style. Its title is "Load \u201cOrivon E2E Site List\u201d?" with the description "Reads and changes three named sites." in bold dark text and the small line "Web3 Score: not judged" under it, then one row: a round icon, the words "Read and change your data on 3 sites: a.example, b.example, c.example" and, at its right end, a rounded chip "Medium" in dark text on amber. Under the row the dim paragraph beginning "It also runs on sites opened from a Web3 name or network". There is no line about pressing twice. The buttons are Cancel as plain text and Add extension filled. Nothing overlaps or is cut, and the chip and dim text are readable in this colour scheme.',
          action: 'Cancelled the first question, started the install of the site-list fixture, which asks for three named sites and no standard, and waited out the guard.',
          ignore: [ADDRESS]
        })
        await answerQuestion(app, 'Cancel')
        expect((await siteList).installed).toBe(false)
        check('no native message box was opened', (await noNativeDialogs(app)).length === 0, JSON.stringify(await noNativeDialogs(app)))
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)
}
