// Visual QA of the Health view of orivon://settings/integrations: a card for the IPFS node switched Off in Loading, for an installed
// integration that cannot answer (with the built-in it can be put back for), and for rows Orivon turned off (with Remove and
// the reason), and for a list another version wrote that Orivon keeps as it is (a banner over the view and a card with the
// way out), each in light and in dark, audited, compared with a machine-local pixel baseline and written to
// qa-artifacts/latest/states/ for a reader (npm run qa:report lists them).
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import type { Integration } from '../../src/contracts/index.js'
import { blockedItem, blockedWords } from '../../src/main/integrations/blocked-lists.js'
import { runPhase } from '../support/e2e-helpers.js'
import { ALL_BUILT_INS, CODE, MINE, SITE, describeBuiltIns, installedRow, openIntegrations, redraw, seedInstalled, turnOff } from '../support/integrations-page-support.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { captureState, checkState, prepareWindow, type Check, type StateSpec } from '../support/qa-visual.js'
import { waitFor } from '../support/smoke-helpers.mjs'

const requested = (process.env['ORIVON_QA_SCHEMES'] ?? 'light,dark').split(',').map((s) => s.trim())
const SCHEMES = requested.filter((s): s is 'light' | 'dark' => s === 'light' || s === 'dark')
if (SCHEMES.length === 0 || SCHEMES.length !== requested.length) {
  throw new Error(`ORIVON_QA_SCHEMES must list "light" and/or "dark", comma-separated; got "${process.env['ORIVON_QA_SCHEMES'] ?? ''}"`)
}

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

/** An installed node that calls a code nothing answers, put first so the browser's own can be put back above it. */
const NEEDY: Integration = { type: 'network-node', id: 'needy', name: 'Price desk', codes: [CODE], uses: [{ code: 'XMR_0_1', why: 'Pays in Monero' }] }
const NEEDY_ID = `${SITE}#needy`

async function state (check: Check, app: ElectronApplication, name: string, spec: StateSpec): Promise<void> {
  await prepareWindow(app)
  checkState(check, await captureState(app, name, spec))
}

const cardIds = async (page: Page): Promise<string[]> => await page.locator('.health-card').evaluateAll((all) => all.map((each) => (each as HTMLElement).dataset['id'] ?? ''))

const request = async (page: Page, domain: string, command: object): Promise<unknown> =>
  await page.evaluate(async ([name, body]) => await (window as unknown as { orivonInternal: { request: (domain: string, command: unknown) => Promise<unknown> } }).orivonInternal.request(name as string, body), [domain, command] as const)

for (const scheme of SCHEMES) {
  it(`orivon://settings/integrations/health has a card for what is not working, with what can be done about it (${scheme})`, async () => {
    const { app, chrome } = await launchShell({ scheme, seedProfile: (dir: string) => { seedInstalled(dir, [installedRow(NEEDY, CODE)]) } })
    try {
      await runPhase('visual state of the Health view with cards', async (check) => {
        await describeBuiltIns(app, ALL_BUILT_INS)
        const page = await openIntegrations(app, chrome, '/health')
        await request(page, 'integrations', { type: 'move', id: NEEDY_ID, key: CODE, toIndex: 0 })
        await request(page, 'integrations', { type: 'arrangeLoading', rows: [{ id: 'ipfs-node', mode: 'off' }] })
        check('the installed integration and the IPFS node have a card', await waitFor(async () => {
          const ids = await cardIds(page)
          return ids.includes(NEEDY_ID) && ids.includes('builtin:ipfs-node')
        }))
        await page.evaluate(() => { document.querySelector('.content')?.scrollTo(0, 0) })
        await page.mouse.move(1270, 20)
        await state(check, app, `integrations-health-${scheme}`, {
          expected: 'orivon://settings/integrations/health is open: the Settings sidebar with the types nested under Integrations and "Health" selected and an amber dot after its name, and in the content the heading "Health" with the grey line "What is not working, and what you can do about it." Under it a column of framed cards, one under another with the same width. Each card has a round letter tile at the left, then the name in bold ("Orivon\'s IPFS node", "Price desk") with a small grey line beside it ("Network node · Built in", "Network node · site.example"), under it a status line with an amber dot: "Needs setup: Turned off in Integrations, under Loading" for the node and "Needs setup: no provider of XMR_0_1" for the Price desk, and under that small buttons. The IPFS node has one button, "Details". The Price desk has three, "Details", "Use the built-in instead" and "Find one". Other built-in integrations of this computer may have cards of their own. No card has a switch. Cards share the same left and right edges, the words are whole and nothing overlaps or is cut.',
          action: 'Described three built-ins for one code, started with an installed integration that calls a code nobody answers, moved it to the top of its list, switched the IPFS node row Off in the load order and opened orivon://settings/integrations/health.'
        })
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)

  it(`orivon://settings/integrations/health reads what Orivon turned off with its reason and a Remove only for what is installed (${scheme})`, async () => {
    const { app, chrome } = await launchShell({ scheme, seedProfile: (dir: string) => { seedInstalled(dir, [installedRow(MINE, CODE)]) } })
    try {
      await runPhase('visual state of the Health view with rows Orivon turned off', async (check) => {
        await describeBuiltIns(app, ALL_BUILT_INS)
        const page = await openIntegrations(app, chrome, '/health')
        await turnOff(app, { [`${SITE}#mine`]: 'It sent addresses away.', 'builtin:beta-feed': 'Its provider was compromised.' })
        await redraw(page)
        check('both rows have a card', await waitFor(async () => {
          const ids = await cardIds(page)
          return ids.includes(`${SITE}#mine`) && ids.includes('builtin:beta-feed')
        }))
        await page.evaluate(() => { document.querySelector('.content')?.scrollTo(0, 0) })
        await page.mouse.move(1270, 20)
        await state(check, app, `integrations-health-turned-off-${scheme}`, {
          expected: 'orivon://settings/integrations/health is open with "Health" selected and an amber dot after its name. The first two cards, in full-strength text, are the rows Orivon turned off: "My feed" ("Network node · site.example") reads "Turned off by Orivon: It sent addresses away." and has the buttons "Details" and a small red-outlined "Remove"; "Beta feed" ("Network node · Built in") reads "Turned off by Orivon: Its provider was compromised." and has only "Details". Each status line has a grey dot, never green, and no card has a switch. Other built-in integrations of this computer may have cards after these. Cards share the same left and right edges, the words wrap inside the card and nothing overlaps or is cut.',
          action: 'Described three built-ins for one code, started with an installed integration for it, opened orivon://settings/integrations/health and marked the second built-in and the installed integration as turned off by Orivon.'
        })
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)

  it(`orivon://settings/integrations says a list another version wrote is kept as it is, over a view and in a card of Health with the way out (${scheme})`, async () => {
    const newer = (dir: string): void => {
      mkdirSync(join(dir, 'integrations'), { recursive: true })
      writeFileSync(join(dir, 'integrations', 'installed.json'), JSON.stringify({ version: 2, entries: [{ id: `${SITE}#newer`, origin: SITE, future: true }] }))
    }
    const { app, chrome } = await launchShell({ scheme, seedProfile: newer })
    try {
      await runPhase('visual states of a list kept as it is', async (check) => {
        await describeBuiltIns(app, ALL_BUILT_INS)
        const page = await openIntegrations(app, chrome, '/')
        check('the banner over the view is drawn', await waitFor(async () => await page.locator('.banner.error.blocked').isVisible()))
        await page.evaluate(() => { document.querySelector('.content')?.scrollTo(0, 0) })
        await page.mouse.move(1270, 20)
        await state(check, app, `integrations-list-kept-banner-${scheme}`, {
          expected: `orivon://settings/integrations is open on its first view, with the Settings sidebar, the types nested under Integrations in it and, in the content, a red-tinted banner that spans the width of the content under the heading "Integrations" and above the first view's heading and reads in whole words: "${blockedWords(['installed.json'])}" The item "Health" nested under Integrations has an amber dot after its name. The words wrap inside the banner and nothing overlaps or is cut.`,
          action: 'Started a profile whose integrations/installed.json is a version-2 list this build does not read, described three built-ins in memory and opened orivon://settings/integrations.'
        })
        await page.locator('.nav-sub', { hasText: 'Health' }).click()
        check('the card of the kept list is drawn and the banner is not', await waitFor(async () => (await cardIds(page)).includes('blocked') && !(await page.locator('.banner.error.blocked').isVisible())))
        await page.evaluate(() => { document.querySelector('.content')?.scrollTo(0, 0) })
        await page.mouse.move(1270, 20)
        await state(check, app, `integrations-health-list-kept-${scheme}`, {
          expected: `orivon://settings/integrations/health is open with "Health" selected and an amber dot after its name. There is no red banner. Under the heading "Health" and the grey line "What is not working, and what you can do about it." the first framed card has a round letter tile at the left, the bold title "Your integrations are kept as they are", and under it an amber dot at the start of the first line of a paragraph of words, the same as the banner of the first view, whole, with the dot beside the first line and not above it. Under the words a thin line separates one entry for the file: "integrations/installed.json" in a monospace face, a grey "· the list of integrations you installed", and under it two small buttons "Start with a new list…" and "Show the file". At the bottom of the card, one small button "Report this problem". Other built-in integrations of this computer may have cards after it. No line says "Everything is working." and no card has a switch. The words wrap inside the card, the cards share the same left and right edges, and nothing overlaps or is cut.`,
          action: 'Opened the Health item of the same profile.'
        })
        await page.getByRole('button', { name: /^Start with a new list…/ }).click()
        check('the confirmation is drawn', await waitFor(async () => (await page.locator('.blocked-file-confirm').count()) === 1))
        await page.evaluate(() => { document.querySelector('.content')?.scrollTo(0, 0) })
        await page.mouse.move(1270, 20)
        await state(check, app, `integrations-health-list-kept-confirm-${scheme}`, {
          expected: `orivon://settings/integrations/health is open with the card "Your integrations are kept as they are". Under the entry for "integrations/installed.json" a paragraph of whole words in strong text reads: "${blockedItem('installed.json').confirm}" Under it three small buttons side by side: a solid red "Start with a new list" with white words, "Cancel" and "Show the file". The paragraph wraps inside the card, the buttons do not overlap it, and nothing is cut.`,
          action: 'Pressed "Start with a new list…" once on the same card.'
        })
        await page.getByRole('button', { name: /^Start with a new list:/ }).click()
        check('the file is moved and the card says so', await waitFor(async () => (await page.locator('.blocked-file-moved').count()) === 1))
        // The name ends in the time of this run; the picture is of the layout, so the digits are fixed before it is taken.
        await page.evaluate(() => {
          const moved = document.querySelector('.blocked-file-moved')
          if (moved !== null) moved.textContent = (moved.textContent ?? '').replace(/set-aside-\d{8}T\d{6}Z/, 'set-aside-20260101T000000Z')
          document.querySelector('.content')?.scrollTo(0, 0)
        })
        await page.mouse.move(1270, 20)
        await state(check, app, `integrations-health-list-kept-moved-${scheme}`, {
          expected: 'orivon://settings/integrations/health is open with the card "Your integrations are kept as they are". Under the entry for "integrations/installed.json" a paragraph reads "The old file is now called installed.json.set-aside-20260101T000000Z. Quit Orivon and start it again to use a new list. Until then nothing is changed." Under it one small button "Show the file", and no "Start with a new list" button. The words wrap inside the card and nothing overlaps or is cut.',
          action: 'Pressed "Start with a new list" a second time, and set the digits of the time in the new name to a fixed value so the picture is the same on every run.'
        })
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)

  it(`orivon://integrations/health says to move a file by hand when Orivon has no copy of it to keep, and offers no new list (${scheme})`, async () => {
    const large = (dir: string): void => {
      mkdirSync(join(dir, 'integrations'), { recursive: true })
      writeFileSync(join(dir, 'integrations', 'installed.json'), ' '.repeat(8 * 1024 * 1024 + 1))
    }
    const { app, chrome } = await launchShell({ scheme, seedProfile: large })
    try {
      await runPhase('visual state of a list kept as it is that cannot be copied', async (check) => {
        await describeBuiltIns(app, ALL_BUILT_INS)
        const page = await openIntegrations(app, chrome, '/health')
        check('the entry says to move the file by hand', await waitFor(async () => (await page.locator('.blocked-file-by-hand').count()) === 1))
        await page.evaluate(() => { window.scrollTo(0, 0) })
        await page.mouse.move(1270, 20)
        await state(check, app, `integrations-health-list-kept-by-hand-${scheme}`, {
          expected: `orivon://integrations/health is open with "Health" selected and an amber dot after its name. The first framed card has a round letter tile at the left and the bold title "Your integrations are kept as they are", and under its paragraph of words a thin line separates one entry for the file: "integrations/installed.json" in a monospace face and a grey "· the list of integrations you installed". Under it a paragraph of whole words reads: "${blockedItem('installed.json', undefined, 'too-large').byHand}" Under the paragraph one small button "Show the file" and no "Start with a new list" button. At the bottom of the card, one small button "Report this problem". The words wrap inside the card, the cards share the same left and right edges, and nothing overlaps or is cut.`,
          action: 'Started a profile whose integrations/installed.json is larger than the 8 MB Orivon reads, so no copy of it is made, and opened Health.'
        })
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)

  it(`orivon://integrations/health lists the files a new list set aside, with their copy, after Orivon starts again (${scheme})`, async () => {
    const bytes = JSON.stringify({ version: 2, entries: [{ id: `${SITE}#newer`, origin: SITE, future: true }] })
    const kept = (dir: string): void => {
      mkdirSync(join(dir, 'integrations'), { recursive: true })
      writeFileSync(join(dir, 'integrations', 'installed.json.set-aside-20260101T000000Z'), bytes)
      writeFileSync(join(dir, 'integrations', 'installed.json.corrupt'), bytes)
    }
    const { app, chrome } = await launchShell({ scheme, seedProfile: kept })
    try {
      await runPhase('visual state of the Health view that lists a file set aside', async (check) => {
        const page = await openIntegrations(app, chrome, '/health')
        check('the file set aside is listed', await waitFor(async () => (await page.locator('.set-aside .blocked-file').count()) === 1))
        await page.evaluate(() => { document.querySelector('.set-aside')?.scrollIntoView({ block: 'start' }) })
        await page.mouse.move(1270, 20)
        await state(check, app, `integrations-health-set-aside-${scheme}`, {
          expected: 'orivon://integrations/health is open and scrolled to its end: "Health" is selected with an amber dot in the types down the left, a column of framed cards of rows that need setup ends above the smaller bold heading "Lists you started over from", and under that heading a grey paragraph reads "Orivon kept each of these files when you started with a new list, with a copy beside it. The version of Orivon that can read one can use it again once you name it back. Orivon never deletes them.", and under a thin line one entry: "integrations/installed.json.set-aside-20260101T000000Z" in a monospace face, a grey line "A copy of it stands beside it: installed.json.corrupt" with the name in a monospace face, and one small button "Show the file". No card has a switch. The words wrap inside the page and nothing overlaps or is cut.',
          action: 'Started a profile that holds a file set aside by an earlier start and the copy of its bytes, with no list that cannot be used, and opened Health.'
        })
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)
}
