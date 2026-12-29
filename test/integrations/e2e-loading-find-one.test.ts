// Integrations > Loading draws a row for each record type nobody gathers, in the real shell: 'Arweave   No source yet   Find one'
// and the same for the Torrent, each with a grip and no mode, between the rows the build's packages declare and HTTPS, where a source that is
// checked stands before a server that is trusted. Such a row holds a place in the order: it is dragged or moved with Alt+Up /
// Alt+Down like a source, the place is kept, and the first source installed for its type takes it.
// 'Find one' looks the record type up in the person's catalogues, on this computer from the feed already kept: it opens
// 'Find a source for Arweave records' with an 'Add <name> to the browser' row for each entry that lists the type, and 'Not now'
// last; Continue on an entry opens the install question of its site; a type no catalogue lists says so and adds nothing. A
// type a source gathers has no such row. The catalogue, its feed and the entry's site are served by the fixture gateway.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-loading-find-one.test.ts
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import type { Integration } from '../../src/contracts/index.js'
import { parseCatalogueFeedText, serializeCatalogueFeed } from '../../src/integrations/catalogue-feed.js'
import { readInstalledEntries } from '../../src/main/integrations/registry-store.js'
import { assertNoElectronSurvivors, closeElectron, profileDirOf } from '../support/launch-electron.mjs'
import { findChrome, waitFor } from '../support/smoke-helpers.mjs'
import { builtIn, describeBuiltIns, installRow, openIntegrations, installedRow, seedInstalled } from '../support/integrations-page-support.js'
import { dragRowBefore } from '../support/list-drag-support.js'
import { loadRowMode, showRows } from '../support/load-order-support.js'
import { answerQuestion, noNativeDialogs, questionGone, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { isPacketRow } from '../support/preinstalled-packets.js'
import { launchPhase, startRig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { scoreSiteFiles } from '../apps/integrations/score-site/site.mjs'
import { feedCid, feedText } from './catalogue-support.js'

const ENTRY = 'arweavegw.eth'
const OTHER = 'bitcoinnode.eth'
const FEED_ROW = 'Fixture catalogue'
const INSTALL_TIMEOUT_MS = 90_000
const EMPTY = '.load-order .lo-empty'
const SOURCES = '.load-order .lo-row'
const PLACES = '.load-order .lo-list > li'
const ARW = 'builtin:no-source-arw'

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const gaps = async (page: Page): Promise<string[]> => await page.locator(EMPTY).evaluateAll((rows) => rows.map((row) => (row as HTMLElement).dataset['recordType'] ?? ''))

/** Every row of the list as drawn, top down: a source by its id, a record type nobody gathers as `gap:<type>`. */
const placesOf = async (page: Page): Promise<string[]> => await page.locator(PLACES).evaluateAll((rows) =>
  rows.map((row) => { const item = row as HTMLElement; return item.dataset['recordType'] === undefined ? item.dataset['id'] ?? '' : `gap:${item.dataset['recordType']}` }))

/** The rows the build's packages declare, in the order a list of places has them: every place that is a row a packet of this build added. */
const builtRows = (places: readonly string[]): string[] => places.filter((id) => isPacketRow({ id }))

/** The order of a new profile: the owner's own record, the rows the build's packages declare, the record types nobody gathers, then the two servers. */
const newProfile = (built: readonly string[]): string[] => ['owner', ...built, 'gap:arw', 'gap:magnet', 'https', 'http']

/** The data-gathering rows the registry files keep for the built-ins and for the rows the pre-installed packages declare (`declaredRows`), in their order: the one list the person orders, kept in two files. */
function keptOrder (userData: string, declaredRows: readonly string[]): string[] {
  const kept = (JSON.parse(readFileSync(join(userData, 'integrations', 'builtins.json'), 'utf8')) as { entries: Array<{ id: string, order: number }> }).entries
  const declared = readInstalledEntries(userData).filter((entry) => declaredRows.includes(entry.id)).map((entry) => ({ id: entry.id, order: entry.order }))
  return [...kept.filter((entry) => entry.id.startsWith('builtin:load-') || entry.id.startsWith('builtin:no-source-')), ...declared].sort((a, b) => a.order - b.order).map((entry) => entry.id.replace('builtin:load-', '').replace('builtin:no-source-', 'gap:'))
}

/** Presses on the grip of the row `id` and carries it to the gap above the row `onto` (`dragRowBefore`); returns once the drop line stands there and the list is at rest, before the release. A row that holds a place for a record type is no `.lo-row`, so the rows are found among every place of the list. */
async function dragAbove (page: Page, id: string, onto: string): Promise<void> {
  if (!await showRows(page, [id, onto])) throw new Error(`${id} and ${onto} do not stand in the window together`)
  await dragRowBefore(page, { grip: page.locator(`${PLACES}[data-id="${id}"] .drag-grip`), onto: page.locator(`${PLACES}[data-id="${onto}"]`), pane: '.load-order' })
}

/** The question on screen, once its title is the wanted one. */
async function waitSheet (app: ElectronApplication, title: string): Promise<Page> {
  let panel: Page | undefined
  const found = await waitFor(async () => {
    try {
      panel = await waitQuestion(app, 3_000)
      return (await readQuestion(panel)).title === title
    } catch {
      return false
    }
  }, INSTALL_TIMEOUT_MS)
  expect(found, `the question "${title}" is on screen`).toBe(true)
  await (panel as Page | undefined)?.waitForSelector('.q:not(.arming)')
  return panel as unknown as Page
}

it('draws a row for each record type nobody gathers, and its Find one lists what the catalogues offer for the type', async () => {
  const entries = [
    { address: ENTRY, name: 'Arweave gateway', summary: 'Loads Arweave transactions.', provides: { recordTypes: ['arw'] } },
    { address: OTHER, name: 'Bitcoin node', provides: { codes: ['BTC_NET_0_1'] } },
    { address: 'ipfs://bafy' + 'a'.repeat(50), name: 'By content address', provides: { recordTypes: ['arw'] } }
  ]
  const feed = feedText('Feed that calls itself something else', entries)
  const cid = await feedCid(feed)
  const catalogue: Integration = { type: 'catalogue', id: 'fixture-catalogue', name: FEED_ROW, feed: `ipfs://${cid}` }
  const sites = { [ENTRY]: await withDeclaredTree(scoreSiteFiles({ scoreAddress: ENTRY, feedUrl: `ipfs://${cid}`, declare: ['search'] })), feed }
  let rig: Awaited<ReturnType<typeof startRig>> | undefined
  let app: ElectronApplication | undefined
  try {
    rig = await startRig(sites, { [ENTRY]: 3 }, { [ENTRY]: [ENTRY] })
    app = await launchPhase(rig, {
      names: { [ENTRY]: ENTRY },
      // The catalogue is a row of the profile and its feed is kept, as an install and a first read would have left them.
      seed: (dir) => {
        seedInstalled(dir, [installedRow(catalogue, 'catalogue', 'https://catalogue.example')], [], [])
        mkdirSync(join(dir, 'integrations', 'feeds'), { recursive: true })
        const parsed = parseCatalogueFeedText(feed)
        writeFileSync(join(dir, 'integrations', 'feeds', `${cid}.json`), parsed.ok ? serializeCatalogueFeed(parsed.feed) : feed)
      }
    })
    await stubNativeDialogs(app)
    const page = await openIntegrations(app, findChrome(app), '/loading')
    await page.waitForSelector(EMPTY)

    // The sources keep their rows (the owner's, the build's and the two servers); the two types nobody gathers stand before the two servers, as rows that are not sources.
    const built = builtRows(await placesOf(page))
    expect(built.length, 'the build declares rows of its own').toBeGreaterThan(0)
    expect(await page.locator(SOURCES).count()).toBe(built.length + 3)
    expect(await placesOf(page)).toEqual(newProfile(built))
    expect(await gaps(page)).toEqual(['arw', 'magnet'])
    for (const [type, badge] of [['arw', 'Arweave'], ['magnet', 'Torrent']] as const) {
      const place = page.locator(`${EMPTY}[data-record-type="${type}"]`)
      expect([await place.locator('.lo-badge').textContent(), await place.locator('.lo-source').textContent(), await place.locator('.lo-find').textContent()]).toEqual([badge, 'No source yet', 'Find one'])
    }
    expect(await page.locator(`${EMPTY} .lo-switch`).count()).toBe(0)
    expect(await page.locator(`${EMPTY} .drag-grip`).evaluateAll((grips) => grips.map((grip) => grip.getAttribute('aria-label')))).toEqual(['Move Arweave, no source yet', 'Move Torrent, no source yet'])
    expect(await page.locator(`${EMPTY}[data-record-type="arw"] .lo-find`).getAttribute('aria-label')).toBe('Find one for Arweave records')

    // Find one for Arweave: the entry that lists the type, by a name it can be added from, then Not now (selected).
    await page.locator(`${EMPTY}[data-record-type="arw"] .lo-find`).click()
    const sheet = await waitSheet(app, 'Find a source for Arweave records')
    const said = await readQuestion(sheet)
    expect(said.options).toEqual(['Add Arweave gateway to the browser', 'Not now'])
    expect(said.picked).toBe('Not now')
    expect(said.buttons).toEqual(['Cancel', 'Continue'])
    expect(await sheet.locator('.q .q-option-detail').first().textContent()).toMatch(/^from Fixture catalogue/)
    await answerQuestion(app, 'Cancel')
    expect(await waitFor(async () => await questionGone(app!))).toBe(true)

    // Nothing in any catalogue lists the Torrent type: the sheet says so and there is nothing to add.
    await page.locator(`${EMPTY}[data-record-type="magnet"] .lo-find`).click()
    const none = await waitSheet(app, 'Find a source for Torrent records')
    const told = await readQuestion(none)
    expect(told.message).toBe('None of your catalogues lists a source for Torrent records yet.')
    expect(told.buttons).toEqual(['OK'])
    expect(told.options).toEqual([])
    await answerQuestion(app, 'OK')
    expect(await waitFor(async () => await questionGone(app!))).toBe(true)

    // Continue on the entry opens the install question of its site, which says what it would be given.
    await page.locator(`${EMPTY}[data-record-type="arw"] .lo-find`).click()
    const again = await waitSheet(app, 'Find a source for Arweave records')
    await again.locator('.q-option[data-option="catalogue-0"]').click()
    await answerQuestion(app, 'Continue')
    const install = await waitFor(async () => {
      try {
        return (await readQuestion(await waitQuestion(app!, 3_000))).title.startsWith('Add Site search to your browser?')
      } catch {
        return false
      }
    }, INSTALL_TIMEOUT_MS)
    expect(install, 'the install question of the entry\'s site is on screen').toBe(true)
    await answerQuestion(app, 'Cancel')
    expect(await waitFor(async () => await questionGone(app!))).toBe(true)

    // Nothing was added: both rows are still there.
    expect(await gaps(page)).toEqual(['arw', 'magnet'])
    expect(await noNativeDialogs(app)).toEqual([])
  } finally {
    if (app !== undefined) await closeElectron(app)
    await rig?.close()
  }
}, QA_TEST_TIMEOUT_MS * 4)

it('draws no row for a record type a source gathers, and names that source\'s type as the rows of the table do', async () => {
  const arweave: Integration = { type: 'data-gathering', id: 'arweave-gateway', name: 'Arweave gateway', records: ['arw'] }
  const { app, chrome } = await launchShell({ seedProfile: (dir: string) => { seedInstalled(dir, [installedRow(arweave, 'arw')], [], []) } })
  try {
    const page = await openIntegrations(app, chrome, '/loading')
    await page.waitForSelector(EMPTY)
    const built = builtRows(await placesOf(page))
    expect(built.length, 'the build declares rows of its own').toBeGreaterThan(0)
    expect(await page.locator(SOURCES).count()).toBe(built.length + 4)
    expect(await gaps(page)).toEqual(['magnet'])
    const installed = page.locator(`${SOURCES}[data-id="https://site.example#arweave-gateway"]`)
    expect(await installed.locator('.lo-badge').textContent()).toBe('Arweave')
    expect(await installed.locator('.lo-source').textContent()).toBe('Arweave gateway')
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

it('takes the row of a record type away when a source for it is added while the page is open, and keeps the keyboard where it was', async () => {
  const { app, chrome } = await launchShell({ seedProfile: (dir: string) => { seedInstalled(dir, [], [], []) } })
  try {
    const page = await openIntegrations(app, chrome, '/loading')
    await page.waitForSelector(EMPTY)
    expect(await gaps(page)).toEqual(['arw', 'magnet'])
    await page.locator(`${EMPTY}[data-record-type="magnet"] .lo-find`).focus()
    await describeBuiltIns(app, [builtIn('Arweave gateway', 'data-gathering', 'arw')])
    expect(await waitFor(async () => (await gaps(page)).join() === 'magnet'), 'the Arweave row went without a reload').toBe(true)
    expect(await page.evaluate(() => (document.activeElement as HTMLElement | null)?.getAttribute('aria-label') ?? '')).toBe('Find one for Torrent records')
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

it('keeps the place of a record type nobody gathers where the person puts it, and a source installed for it takes that place', async () => {
  const arweave: Integration = { type: 'data-gathering', id: 'arweave-gateway', name: 'Arweave gateway', records: ['arw'] }
  const { app, chrome } = await launchShell({ seedProfile: (dir: string) => { seedInstalled(dir, [], [], []) } })
  try {
    const page = await openIntegrations(app, chrome, '/loading')
    await page.waitForSelector(EMPTY)
    const built = builtRows(await placesOf(page))
    expect(built.length, 'the build declares rows of its own').toBeGreaterThan(0)
    expect(await placesOf(page)).toEqual(newProfile(built))
    const last = built[built.length - 1] as string
    const before = built.slice(0, -1)
    // The pointer reaches only what is on screen: the whole table is brought up under the top of the page.
    await page.evaluate(() => { document.querySelector('.load-order')?.scrollIntoView({ block: 'start' }) })

    // A drag by the grip puts the Arweave row above the last row the build declares, after the others, and the registry keeps it there.
    await dragAbove(page, ARW, last)
    expect(await waitFor(async () => await page.locator(`${PLACES}.drag-lifted`).count() === 1 && await page.locator('.lo-list .drop-line:not([hidden])').count() === 1)).toBe(true)
    await page.mouse.up()
    const dragged = ['owner', ...before, 'gap:arw', last, 'gap:magnet', 'https', 'http']
    expect(await waitFor(async () => (await placesOf(page)).join() === dragged.join()), `the Arweave row went above the last row of the build: ${(await placesOf(page)).join()}`).toBe(true)
    expect(keptOrder(profileDirOf(app) as string, built)).toEqual(dragged)
    expect(await page.locator(`${SOURCES}`).count()).toBe(built.length + 3)

    // Alt+Down on the Torrent row's grip moves it below HTTPS, and says so.
    await page.locator(`${EMPTY}[data-record-type="magnet"] .drag-grip`).focus()
    await page.keyboard.press('Alt+ArrowDown')
    const nudged = ['owner', ...before, 'gap:arw', last, 'https', 'gap:magnet', 'http']
    expect(await waitFor(async () => (await placesOf(page)).join() === nudged.join()), `the Torrent row went below HTTPS: ${(await placesOf(page)).join()}`).toBe(true)
    expect(await waitFor(async () => (await page.locator('.load-order > [role="status"]').textContent()) === `Torrent moved to ${String(built.length + 4)} of ${String(built.length + 5)}`)).toBe(true)
    expect(await page.evaluate(() => (document.activeElement as HTMLElement | null)?.getAttribute('aria-label') ?? '')).toBe('Move Torrent, no source yet')

    // The first source installed for Arweave lands where its row stood: the row is replaced by the source, with its mode control.
    await installRow(app, installedRow(arweave, 'arw'))
    const installed = ['owner', ...before, 'https://site.example#arweave-gateway', last, 'https', 'gap:magnet', 'http']
    expect(await waitFor(async () => (await placesOf(page)).join() === installed.join()), `the Arweave source took the row's place: ${(await placesOf(page)).join()}`).toBe(true)
    expect(await loadRowMode(page, 'https://site.example#arweave-gateway')).toBe('on')
    expect(await gaps(page)).toEqual(['magnet'])
    expect(keptOrder(profileDirOf(app) as string, built)).toEqual(['owner', ...before, 'gap:arw', last, 'https', 'gap:magnet', 'http'])
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS * 2)

