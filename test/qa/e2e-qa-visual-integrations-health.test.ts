// Visual QA of the Health view of orivon://settings/integrations: a card for the IPFS node switched Off in Loading, for an installed
// integration that cannot answer (with the built-in it can be put back for), and for rows Orivon turned off (with Remove and
// the reason), for a site that a record or a row of installed.json this version cannot read is kept for (with the way out), for the records and rows that name no site (a card with no site), and for a list another version wrote that Orivon keeps as it is
// (a banner over the view and a card with the way out), each in light and in dark, audited, compared with a machine-local pixel baseline and written to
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
import { problemRows } from '../../src/renderer/pages/integrations/model.js'
import type { Snapshot } from '../../src/renderer/pages/integrations/types.js'
import { runPhase } from '../support/e2e-helpers.js'
import { ALL_BUILT_INS, CODE, MINE, SITE, describeBuiltIns, installedRow, openIntegrations, openPlace, redraw, scrollSidebarTo, seedInstalled, turnOff, waitDisarmed } from '../support/integrations-page-support.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { captureState, checkState, prepareWindow, type Check, type StateSpec } from '../support/qa-visual.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { NODE_ID as IPFS_NODE_CARD, NODE_ROW_ID as IPFS_NODE } from '../../src/packages/ipfs/integration/tests/ipfs-rows.test-helpers.js'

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

/**
 * Whether the Health view has a card for each integration main says needs one, and no integration is still starting. A host that is starting has no card yet and gets one, or none, when it has started (the
 * Swarm node's does, a moment after the page opens), and a card that comes in above a scrolled view moves everything under it down.
 */
async function healthDrawn (page: Page): Promise<boolean> {
  const snapshot = await request(page, 'integrations', { type: 'list' }) as Snapshot
  if (snapshot.rows.some((row) => row.health.status === 'starting')) return false
  const wanted = problemRows(snapshot).map((row) => row.id).sort()
  const drawn = (await cardIds(page)).sort()
  return wanted.length === drawn.length && wanted.every((id, at) => id === drawn[at])
}

for (const scheme of SCHEMES) {
  it(`orivon://settings/integrations/health has a card for what is not working, with what can be done about it (${scheme})`, async () => {
    const { app, chrome } = await launchShell({ scheme, seedProfile: (dir: string) => { seedInstalled(dir, [installedRow(NEEDY, CODE)]) } })
    try {
      await runPhase('visual state of the Health view with cards', async (check) => {
        await describeBuiltIns(app, ALL_BUILT_INS)
        const page = await openIntegrations(app, chrome, '/health')
        await request(page, 'integrations', { type: 'move', id: NEEDY_ID, key: CODE, toIndex: 0 })
        await request(page, 'integrations', { type: 'arrangeLoading', rows: [{ id: IPFS_NODE, mode: 'off' }] })
        check('the installed integration and the IPFS node have a card', await waitFor(async () => {
          const ids = await cardIds(page)
          return ids.includes(NEEDY_ID) && ids.includes(IPFS_NODE_CARD)
        }))
        await page.evaluate(() => { document.querySelector('.content')?.scrollTo(0, 0) })
        await page.mouse.move(1270, 20)
        await state(check, app, `integrations-health-${scheme}`, {
          expected: 'orivon://settings/integrations/health is open: the Settings sidebar with its one line "Integrations" highlighted and a small orange dot at its right end, no line nested under it, and in the content the page heading "Integrations" with its grey line and the button "Add from a site..." at the right, under them a small link "Integrations" with a chevron pointing left before it, then the title "Health" with the grey line "What is not working, and what you can do about it." Under it a column of framed cards, one under another with the same width. Each card has a tile at the left (a letter or the mark of the integration), then the name in bold, a small grey "Web?" mark (a grey dot before the word, as no provider has judged these rows) and a small grey line beside them, under it a status line with an amber dot, and under that small buttons. The first card is the Price desk ("Network node · site.example"): "Needs setup: no provider of XMR_0_1", and three buttons, "Details", "Use the built-in instead" and "Find one". Cards of other integrations of this computer that need setup follow it, each with its own words and buttons (the IPFS node\'s card is further down: the next state brings it into view). No card has a switch. Cards share the same left and right edges, the words are whole and nothing overlaps or is cut.',
          action: 'Described three built-ins for one code, started with an installed integration that calls a code nobody answers, moved it to the top of its list, switched the IPFS node row Off in the load order and opened orivon://settings/integrations/health.'
        })
        await page.locator(`.health-card[data-id="${IPFS_NODE_CARD}"]`).evaluate((card) => { card.scrollIntoView({ block: 'start' }) })
        await page.mouse.move(1270, 20)
        await state(check, app, `integrations-health-ipfs-node-${scheme}`, {
          expected: 'orivon://settings/integrations/health is open and scrolled to the card of the IPFS node, which stands at the top of the content: a framed card with a small teal cube at the left, the name "Orivon\'s IPFS node" in bold, a small grey "Web?" mark and the small grey line "Network node · ipfs.orivon.eth", under it a status line with an amber dot, "Needs setup: Turned off in Integrations, under Loading", and under that one small button, "Details". No card has a switch. The card shares its left and right edges with the cards around it, the words are whole and nothing overlaps or is cut.',
          action: 'Scrolled the Health view to the card of the IPFS node, whose row was switched Off in the load order.'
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
          expected: 'orivon://settings/integrations/health is open with the Settings line "Integrations" highlighted and a small orange dot at its right end, and the link "Integrations" over the title "Health". The first two cards, in full-strength text, are the rows Orivon turned off: "My feed" ("Network node · site.example") reads "Turned off by Orivon: It sent addresses away." and has the buttons "Details" and a small red-outlined "Remove"; "Beta feed" ("Network node · Built in") reads "Turned off by Orivon: Its provider was compromised." and has only "Details". Each card wears a small grey "Web?" mark between its name and its grey line. Each status line has a grey dot, never green, and no card has a switch. Other built-in integrations of this computer may have cards after these. Cards share the same left and right edges, the words wrap inside the card and nothing overlaps or is cut.',
          action: 'Described three built-ins for one code, started with an installed integration for it, opened orivon://settings/integrations/health and marked the second built-in and the installed integration as turned off by Orivon.'
        })
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)

  it(`orivon://settings/integrations/health names the site a record this version cannot read is kept for, what it holds and the way out (${scheme})`, async () => {
    const kept = 'https://kept.example'
    const seed = (dir: string): void => {
      seedInstalled(dir, [installedRow(MINE, CODE)])
      mkdirSync(join(dir, 'integrations'), { recursive: true })
      writeFileSync(join(dir, 'integrations', 'grants.json'), `{"version":1,"grants":[{ "principal": "integration:${kept}#future", "origin": "${kept}", "declarationId": "future", "type": "teleport", "bundleHash": "sha256:feed", "big": 12345678901234567890 }]}`)
    }
    const { app, chrome } = await launchShell({ scheme, seedProfile: seed })
    try {
      await runPhase('visual state of the Health view with a kept record', async (check) => {
        await describeBuiltIns(app, ALL_BUILT_INS)
        const page = await openIntegrations(app, chrome, '/health')
        check('the site has a card and nothing says everything is working', await waitFor(async () => await page.locator('.kept-card').count() === 1) && await page.locator('.health-ok').count() === 0)
        check('the card names the site and offers the way out', (await page.locator('.kept-card .card-name').textContent()) === kept && (await page.locator('.kept-card .btn').textContent()) === 'Set aside, keeping a copy')
        await page.evaluate(() => { window.scrollTo(0, 0) })
        await page.mouse.move(1270, 20)
        await state(check, app, `integrations-health-kept-record-${scheme}`, {
          expected: 'orivon://settings/integrations/health is open with the Settings line "Integrations" highlighted and a small orange dot at its right end, and the link "Integrations" over the title "Health", and the heading "Health" with its grey line. There is no sentence saying everything is working. The first card under the heading, framed and full width, has no letter tile: the bold site name "https://kept.example" with the small grey words "Records this version cannot read" beside it, under it an amber dot at the start of the first line of the sentence, the dot never on a line of its own, "1 record that this version of Orivon cannot read is kept for this site. This version leaves it as written and acts on nothing it names: an integration of the site it holds does not run for the site, and the files the site runs from stay as they are. If a newer version of Orivon wrote it, that version may read it. Otherwise set it aside: a copy of grants.json is kept first." wrapped inside the card, and under it one small red-outlined button "Set aside, keeping a copy". Cards for built-in integrations that need setup follow it. The words are whole, the button sits under them on the left edge of the text, and nothing overlaps or is cut.',
          action: 'Started with a grants.json that holds a record this version cannot read, naming a site and the files it runs from, and opened orivon://settings/integrations/health.'
        })
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)

  it(`orivon://settings/integrations/health says what setting aside ends before the second press, and lists the copy it kept afterwards (${scheme})`, async () => {
    const kept = 'https://kept.example'
    const seed = (dir: string): void => {
      mkdirSync(join(dir, 'integrations'), { recursive: true })
      writeFileSync(join(dir, 'integrations', 'grants.json'), `{"version":1,"grants":[{ "principal": "integration:${kept}#future", "origin": "${kept}", "declarationId": "future", "type": "teleport", "bundleHash": "sha256:feed", "big": 12345678901234567890 }]}`)
    }
    const { app, chrome } = await launchShell({ scheme, seedProfile: seed })
    try {
      await runPhase('visual states of setting aside a kept record', async (check) => {
        await describeBuiltIns(app, ALL_BUILT_INS)
        const page = await openIntegrations(app, chrome, '/health')
        const card = page.locator('.kept-card')
        check('the site has a card', await waitFor(async () => await card.count() === 1))
        await card.locator('.btn').click()
        check('the first press says what a set-aside ends and that a newer version will not find the records', await waitFor(async () => (await card.locator('.card-confirm').textContent().catch(() => null))?.startsWith('Press again to set it aside. A copy of grants.json is kept first. It ends what the integrations it held were given') === true))
        await page.evaluate(() => { window.scrollTo(0, 0) })
        await page.mouse.move(1270, 20)
        await state(check, app, `integrations-health-kept-armed-${scheme}`, {
          expected: 'orivon://settings/integrations/health is open with the Settings line "Integrations" highlighted and a small orange dot at its right end, and the link "Integrations" over the title "Health". The first card, framed and full width, names "https://kept.example" with the small grey words "Records this version cannot read" beside it, and under the name its amber dot and sentence as before. Under that sentence, in smaller grey text wrapped whole inside the card, "Press again to set it aside. A copy of grants.json is kept first. It ends what the integrations it held were given (their grants, their use of an Account and the choice to run them for the site), and a newer version of Orivon will no longer find it in grants.json." and under it the small red-filled button "Press again to set aside". Cards for built-in integrations that need setup follow. Nothing overlaps or is cut.',
          action: 'Started with a grants.json that holds a record this version cannot read, opened orivon://settings/integrations/health and pressed Set aside, keeping a copy once.'
        })
        // The capture may have taken longer than the first press stays armed: the two presses are made again, one after the other.
        await waitDisarmed(card.locator('.btn.armed'))
        await card.locator('.btn').click()
        await card.locator('.btn.armed').click()
        await page.locator('.health-done').waitFor()
        check('the copy is listed under the cards', await waitFor(async () => await page.locator('.health-copies-list li').count() === 1))
        await page.evaluate(() => {
          for (const each of document.querySelectorAll<HTMLElement>('.health-done, .health-copies-list li')) {
            each.textContent = (each.textContent ?? '').replace(/grants\.set-aside-\d+\.json/, 'grants.set-aside-1700000000000.json').replace(/\(\d{4}-\d\d-\d\d \d\d:\d\d UTC\)/, '(2023-11-14 22:13 UTC)')
          }
          window.scrollTo(0, 0)
        })
        await page.mouse.move(1270, 20)
        await state(check, app, `integrations-health-kept-set-aside-${scheme}`, {
          expected: 'orivon://settings/integrations/health is open with the link "Integrations" over the title "Health". Under the heading "Health" and its grey line, a line of text reading "Set aside 1 record kept for https://kept.example, and took back what the integrations it held were given. A copy of the file that held it is kept as grants.set-aside-1700000000000.json in the integrations folder of your profile." wrapped whole across the pane. The card of the site is gone, and the cards of built-in integrations that need setup follow. Nothing overlaps or is cut.',
          action: 'Pressed Set aside, keeping a copy a second time.'
        })
        await page.evaluate(() => { document.querySelector('.health-copies')?.scrollIntoView({ block: 'end' }) })
        await page.mouse.move(1270, 20)
        await state(check, app, `integrations-health-kept-copies-${scheme}`, {
          expected: 'orivon://settings/integrations/health scrolled to its end. After the last card, a small bold heading "Copies kept", under it grey text "Setting records aside keeps a copy of grants.json in the integrations folder of your profile. Delete a copy there when you no longer want it." and under that one bullet "grants.set-aside-1700000000000.json (2023-11-14 22:13 UTC)". The words are whole, the list sits under the text on its left edge, and nothing overlaps or is cut.',
          action: 'Scrolled the Health view to its end after the set-aside.'
        })
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)

  it(`orivon://settings/integrations/health names both files a site is kept in when a record and a row of installed.json hold it, and lists a copy of each afterwards (${scheme})`, async () => {
    const kept = 'https://kept.example'
    const seed = (dir: string): void => {
      mkdirSync(join(dir, 'integrations'), { recursive: true })
      writeFileSync(join(dir, 'integrations', 'installed.json'), JSON.stringify({ version: 1, entries: [{ id: `${kept}#future`, origin: kept, type: 'teleport' }] }))
      writeFileSync(join(dir, 'integrations', 'grants.json'), `{"version":1,"grants":[{ "principal": "integration:${kept}#other", "origin": "${kept}", "declarationId": "other", "type": "teleport", "bundleHash": "sha256:feed", "big": 12345678901234567890 }]}`)
    }
    const { app, chrome } = await launchShell({ scheme, seedProfile: seed })
    try {
      await runPhase('visual states of a site kept in two files', async (check) => {
        await describeBuiltIns(app, ALL_BUILT_INS)
        const page = await openIntegrations(app, chrome, '/health')
        const card = page.locator('.kept-card')
        check('one card for the site, counting both', await waitFor(async () => await card.count() === 1) && (await card.locator('.card-words').textContent() ?? '').startsWith('2 records that this version of Orivon cannot read are kept for this site.'))
        await page.evaluate(() => { window.scrollTo(0, 0) })
        await page.mouse.move(1270, 20)
        await state(check, app, `integrations-health-kept-two-files-${scheme}`, {
          expected: 'orivon://settings/integrations/health is open with the Settings line "Integrations" highlighted and a small orange dot at its right end, and the link "Integrations" over the title "Health". The first card, framed and full width and with no letter tile, names "https://kept.example" with the small grey words "Records this version cannot read" beside it, and under the name an amber dot at the start of the first line of a sentence that reads "2 records that this version of Orivon cannot read are kept for this site. This version leaves them as written and acts on nothing they name: an integration of the site they hold does not run for the site, and the files the site runs from stay as they are. 1 of them is an installed integration, kept in installed.json. If a newer version of Orivon wrote them, that version may read them. Otherwise set them aside: a copy of each of grants.json and installed.json is kept first.", wrapped whole inside the card, and under it one small red-outlined button "Set aside, keeping a copy". Cards for built-in integrations that need setup follow. Nothing overlaps or is cut.',
          action: 'Started with a record in grants.json and a row in installed.json that this version cannot read, both naming one site, and opened orivon://settings/integrations/health.'
        })
        await card.locator('.btn').click()
        check('the first press names both files', await waitFor(async () => (await card.locator('.card-confirm').textContent().catch(() => null))?.includes('no longer find them in grants.json or installed.json') === true))
        await card.locator('.btn.armed').click()
        await page.locator('.health-done').waitFor()
        check('both copies are listed under the cards', await waitFor(async () => await page.locator('.health-copies-list li').count() === 2))
        await page.evaluate(() => {
          for (const each of document.querySelectorAll<HTMLElement>('.health-done, .health-copies-list li')) {
            each.textContent = (each.textContent ?? '').replace(/(grants|installed)\.set-aside-\d+\.json/g, '$1.set-aside-1700000000000.json').replace(/\(\d{4}-\d\d-\d\d \d\d:\d\d UTC\)/, '(2023-11-14 22:13 UTC)')
          }
          document.querySelector('.health-copies')?.scrollIntoView({ block: 'end' })
        })
        await page.mouse.move(1270, 20)
        await state(check, app, `integrations-health-kept-two-copies-${scheme}`, {
          expected: 'orivon://settings/integrations/health scrolled to its end. After the last card, a small bold heading "Copies kept", under it grey text "Setting records aside keeps a copy of grants.json or installed.json in the integrations folder of your profile. Delete a copy there when you no longer want it." and under that two bullets, "grants.set-aside-1700000000000.json (2023-11-14 22:13 UTC)" and "installed.set-aside-1700000000000.json (2023-11-14 22:13 UTC)". The words are whole, the list sits under the text on its left edge, and nothing overlaps or is cut.',
          action: 'Pressed Set aside, keeping a copy twice and scrolled the Health view to its end.'
        })
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)

  it(`orivon://settings/integrations/health has one card with no site for a record and a row that name none, names both files, and lists a copy of each after the set-aside (${scheme})`, async () => {
    const seed = (dir: string): void => {
      mkdirSync(join(dir, 'integrations'), { recursive: true })
      writeFileSync(join(dir, 'integrations', 'installed.json'), JSON.stringify({ version: 1, entries: [{ type: 'teleport', note: 'names nobody either' }] }))
      writeFileSync(join(dir, 'integrations', 'grants.json'), '{"version":1,"grants":[{"type":"teleport","note":"names nobody"}]}')
    }
    const { app, chrome } = await launchShell({ scheme, seedProfile: seed })
    try {
      await runPhase('visual states of the card of records that name no site', async (check) => {
        await describeBuiltIns(app, ALL_BUILT_INS)
        const page = await openIntegrations(app, chrome, '/health')
        const card = page.locator('.kept-no-site')
        check('one card with no site is drawn first, counting both files', await waitFor(async () => await card.count() === 1) && await page.locator('.kept-card').count() === 1 && (await card.locator('.card-name').textContent()) === 'Records that name no site' && (await card.locator('.card-words').textContent() ?? '').startsWith('2 records that this version of Orivon cannot read are kept and name no site.'))
        await page.evaluate(() => { window.scrollTo(0, 0) })
        await page.mouse.move(1270, 20)
        await state(check, app, `integrations-health-kept-no-site-${scheme}`, {
          expected: 'orivon://settings/integrations/health is open with the Settings line "Integrations" highlighted and a small orange dot at its right end, and the link "Integrations" over the title "Health", and the heading "Health" with its grey line. There is no sentence saying everything is working. The first card under the heading, framed and full width, has no letter tile: the bold title "Records that name no site" with the small grey words "Records this version cannot read" beside it, under it an amber dot at the start of the first line of the sentence, the dot never on a line of its own, "2 records that this version of Orivon cannot read are kept and name no site. This version leaves them as written. They could stand for any integration, so no integration a site offers runs for the site while they are kept. 1 of them is a row of the list of integrations you installed, kept in installed.json. If a newer version of Orivon wrote them, that version may read them. Otherwise set them aside: a copy of each of grants.json and installed.json is kept first." wrapped inside the card, and under it one small red-outlined button "Set aside, keeping a copy". The card shows no site address. Cards for built-in integrations that need setup follow it. The words are whole, the button sits under them on the left edge of the text, and nothing overlaps or is cut.',
          action: 'Started with a record in grants.json and a row in installed.json that this version cannot read and that name no site, and opened orivon://settings/integrations/health.'
        })
        await card.locator('.btn').click()
        check('the first press names both files and that every site asks again', await waitFor(async () => (await card.locator('.card-confirm').textContent().catch(() => null))?.includes('at every site') === true && (await card.locator('.card-confirm').textContent())?.includes('in grants.json or installed.json') === true))
        await page.evaluate(() => { window.scrollTo(0, 0) })
        await page.mouse.move(1270, 20)
        await state(check, app, `integrations-health-kept-no-site-armed-${scheme}`, {
          expected: 'orivon://settings/integrations/health is open with the Settings line "Integrations" highlighted and a small orange dot at its right end, and the link "Integrations" over the title "Health". The first card, framed and full width, is titled "Records that name no site" with the small grey words "Records this version cannot read" beside it, and under the title its amber dot and sentence as before. Under that sentence, in smaller grey text wrapped whole inside the card, "Press again to set them aside. A copy of each of grants.json and installed.json is kept first. It ends what the integrations they held were given at every site (their grants, their use of an Account and the choice to run them for a site), so each site asks again, and a newer version of Orivon will no longer find them in grants.json or installed.json." and under it the small red-filled button "Press again to set aside" with white words. The words are whole and nothing overlaps or is cut.',
          action: 'Started with a record and a row that name no site, opened orivon://settings/integrations/health and pressed Set aside, keeping a copy once.'
        })
        // The capture may have taken longer than the first press stays armed: the two presses are made again, one after the other.
        await waitDisarmed(card.locator('.btn.armed'))
        await card.locator('.btn').click()
        await card.locator('.btn.armed').click()
        await page.locator('.health-done').waitFor()
        check('both copies are listed under the cards', await waitFor(async () => await page.locator('.health-copies-list li').count() === 2) && await page.locator('.kept-card').count() === 0)
        await page.evaluate(() => {
          for (const each of document.querySelectorAll<HTMLElement>('.health-done, .health-copies-list li')) {
            each.textContent = (each.textContent ?? '').replace(/(grants|installed)\.set-aside-\d+\.json/g, '$1.set-aside-1700000000000.json').replace(/\(\d{4}-\d\d-\d\d \d\d:\d\d UTC\)/, '(2023-11-14 22:13 UTC)')
          }
          window.scrollTo(0, 0)
        })
        await page.mouse.move(1270, 20)
        await state(check, app, `integrations-health-kept-no-site-set-aside-${scheme}`, {
          expected: 'orivon://settings/integrations/health is open with the link "Integrations" over the title "Health". Under the heading "Health" and its grey line, a line of text reading "Set aside 2 records that name no site, and took back what the integrations they held were given. Copies of the files that held them are kept as grants.set-aside-1700000000000.json and installed.set-aside-1700000000000.json in the integrations folder of your profile." wrapped whole across the pane. The card with no site is gone, and the cards of built-in integrations that need setup follow. Nothing overlaps or is cut.',
          action: 'Pressed Set aside, keeping a copy a second time.'
        })
        await page.evaluate(() => { document.querySelector('.health-copies')?.scrollIntoView({ block: 'end' }) })
        await page.mouse.move(1270, 20)
        await state(check, app, `integrations-health-kept-no-site-copies-${scheme}`, {
          expected: 'orivon://settings/integrations/health scrolled to its end. After the last card, a small bold heading "Copies kept", under it grey text "Setting records aside keeps a copy of grants.json or installed.json in the integrations folder of your profile. Delete a copy there when you no longer want it." and under that two bullets, "grants.set-aside-1700000000000.json (2023-11-14 22:13 UTC)" and "installed.set-aside-1700000000000.json (2023-11-14 22:13 UTC)". The words are whole, the list sits under the text on its left edge, and nothing overlaps or is cut.',
          action: 'Scrolled the Health view to its end after the set-aside.'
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
        await scrollSidebarTo(page)
        await page.mouse.move(1270, 20)
        await state(check, app, `integrations-list-kept-banner-${scheme}`, {
          expected: `orivon://settings/integrations is open on its index of sections, with the Settings sidebar scrolled so that its one line "Integrations" is highlighted with a small orange dot at its right end and no line is nested under it, and, in the content, a red-tinted banner that spans the width of the content under the title "PLAY WITH OWNERSHIP" (with its grey line, the button "Add from a site..." and the search box at the right of the title) and above the heading "PACKAGES" and its shelf of cards, and reads in whole words: "${blockedWords(['installed.json'])}" The shelf of package cards (Orivon Wallet, Nym and the start of THORChain) follows the banner, and under it the link "See all packages". The words wrap inside the banner and nothing overlaps or is cut.`,
          action: 'Started a profile whose integrations/installed.json is a version-2 list this build does not read, described three built-ins in memory, opened orivon://settings/integrations and scrolled the sidebar list so that the Integrations line stands at its top.'
        })
        await openPlace(page, 'Health')
        check('the card of the kept list is drawn and the banner is not', await waitFor(async () => (await cardIds(page)).includes('blocked') && !(await page.locator('.banner.error.blocked').isVisible())))
        await page.evaluate(() => { document.querySelector('.content')?.scrollTo(0, 0) })
        await page.mouse.move(1270, 20)
        await state(check, app, `integrations-health-list-kept-${scheme}`, {
          expected: `orivon://settings/integrations/health is open with the Settings line "Integrations" highlighted and a small orange dot at its right end, and the link "Integrations" over the title "Health". There is no red banner. Under the heading "Health" and the grey line "What is not working, and what you can do about it." the first framed card has a round letter tile at the left, the bold title "Your integrations are kept as they are", and under it an amber dot at the start of the first line of a paragraph of words, the same as the banner of the first view, whole, with the dot beside the first line and not above it. Under the words a thin line separates one entry for the file: "integrations/installed.json" in a monospace face, a grey "· the list of integrations you installed", and under it two small buttons "Start with a new list…" and "Show the file". At the bottom of the card, one small button "Report this problem". Other built-in integrations of this computer may have cards after it. No line says "Everything is working." and no card has a switch. The words wrap inside the card, the cards share the same left and right edges, and nothing overlaps or is cut.`,
          action: 'Opened the Health item of the same profile.'
        })
        await page.getByRole('button', { name: /^Start with a new list…/ }).click()
        check('the confirmation is drawn', await waitFor(async () => (await page.locator('.blocked-file-confirm').count()) === 1))
        await page.evaluate(() => { document.querySelector('.content')?.scrollTo(0, 0) })
        await page.mouse.move(1270, 20)
        await state(check, app, `integrations-health-list-kept-confirm-${scheme}`, {
          expected: `orivon://settings/integrations/health is open with the card "Your integrations are kept as they are". Under the entry for "integrations/installed.json" a paragraph of whole words in strong text reads: "${blockedItem('installed.json').confirm}" Under it three small buttons side by side: a solid red "Start with a new list" with white words, "Cancel" and "Show the file", and under them, on a row of their own, a fourth small button "Report this problem". The paragraph wraps inside the card, the buttons do not overlap it, and nothing is cut.`,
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
          expected: `orivon://settings/integrations/health is open with the Settings line "Integrations" highlighted and a small orange dot at its right end, and the link "Integrations" over the title "Health". The first framed card has a round letter tile at the left and the bold title "Your integrations are kept as they are", and under its paragraph of words a thin line separates one entry for the file: "integrations/installed.json" in a monospace face and a grey "· the list of integrations you installed". Under it a paragraph of whole words reads: "${blockedItem('installed.json', undefined, 'too-large').byHand}" Under the paragraph one small button "Show the file" and no "Start with a new list" button. At the bottom of the card, one small button "Report this problem". The words wrap inside the card, the cards share the same left and right edges, and nothing overlaps or is cut.`,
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
        check('every integration that needs setup has its card above it, and none is still starting', await waitFor(async () => await healthDrawn(page)))
        await page.evaluate(() => { const content = document.querySelector('.content'); content?.scrollTo(0, content.scrollHeight) })
        await page.mouse.move(1270, 20)
        await state(check, app, `integrations-health-set-aside-${scheme}`, {
          expected: 'orivon://settings/integrations/health is open and scrolled to its end: the Settings line "Integrations" is highlighted with a small orange dot at its right end, a column of framed cards of rows that need setup ends above the smaller bold heading "Lists you started over from", and under that heading a grey paragraph reads "Orivon kept each of these files when you started with a new list. The version of Orivon that can read one can use it again once you name it back. Orivon never deletes them.", and under a thin line one entry: "integrations/installed.json.set-aside-20260101T000000Z" in a monospace face, a grey line "A copy of it stands beside it: installed.json.corrupt" with the name in a monospace face, and one small button "Show the file". No card has a switch. The words wrap inside the page and nothing overlaps or is cut.',
          action: 'Started a profile that holds a file set aside by an earlier start and the copy of its bytes, with no list that cannot be used, and opened Health.'
        })
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)
}
