// Visual QA of the "Site access" card on the details page of an extension at orivon://extensions/details: the choice with the
// extension reaching all sites, and with it limited to the sites in a list, in light and in dark, audited, compared with a
// machine-local pixel baseline and written to qa-artifacts/latest/states/ for a reader (npm run qa:report lists them). The
// extension is the content-marker fixture, seeded the way a saved registry replays at start.
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { runPhase } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { captureState, checkState, prepareWindow, type Check, type Rect, type StateSpec } from '../support/qa-visual.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { seedFixture, waitRecovered } from '../extensions/extensions-e2e-helpers.js'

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
  await chrome.evaluate((at) => { (window as unknown as { orivonShell: { openInternal: (page: string, path?: string) => void } }).orivonShell.openInternal('extensions', at) }, `/details?id=${id}`)
  expect(await waitFor(() => app.windows().some((window) => window.url().startsWith('orivon://extensions')))).toBe(true)
  const page = app.windows().find((window) => window.url().startsWith('orivon://extensions')) as Page
  await page.waitForLoadState('load')
  await page.waitForSelector('#section-site-access .segmented')
  return page
}

/** Leaves out the About card, which carries the extension's id and the folder it was loaded from: both change on every run. */
async function showCard (page: Page): Promise<void> {
  await page.addStyleTag({ content: '#section-about { display: none; }' })
  await page.evaluate(() => { window.scrollTo(0, 0) })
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
        await showCard(page)
        await state(check, app, `extension-site-access-all-${scheme}`, {
          expected: 'orivon://extensions is open on the details page of "Orivon E2E Content Marker": a link "All extensions", its tile, name and "Version 1.0.0", and its on and off switch with Remove at the right. Under them a card titled "Site access" (the About card is hidden for this capture, since its id and folder change on every run). Inside it a two-part switch reads "All sites" (chosen: tinted, bold) and "Only these sites"; under it a dim line "The extension can read and change every site it asks for." and, last, a dim line "Changing this reloads the extension.". Below it a card "Private windows" with one switch that is off. Nothing overlaps or is cut at a side, and the dim text is readable in this colour scheme.',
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
        await showCard(page)
        await state(check, app, `extension-site-access-sites-${scheme}`, {
          expected: 'The same details page, the head as before and the About card left out, with the "Site access" card under the head, now with "Only these sites" chosen (tinted, bold) and "All sites" plain. Under the switch the dim line "The extension can read and change only the sites below, and no other." Then one boxed list of two rows, "example.com" and "news.example.org and its subdomains", each with a small button "Remove" at its right end. Under the list a wide text field holding the words "not a site" with a button "Add a site" at its right, and under the field a line of red text (pale red in the dark scheme) reading `"not a site" is not a site. Use a name such as example.com.`. Last, the dim line "Changing this reloads the extension.", and the "Private windows" card under the card. Nothing overlaps or is cut at a side, and the dim text is readable in this colour scheme.',
          action: 'Chose Only these sites, added example.com and *.news.example.org, then typed a text that is no site and pressed Add a site.',
          ignore: [ADDRESS]
        })
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)
}
