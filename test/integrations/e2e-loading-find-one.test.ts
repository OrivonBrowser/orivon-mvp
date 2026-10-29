// Integrations > Loading draws a row for each record type nobody gathers, in the real shell: 'Arweave   No source yet   Find one'
// and the same for the Torrent, with no grip, no mode and no place in the order, and the six sources above them untouched.
// 'Find one' looks the record type up in the person's catalogues, on this computer from the feed already kept: it opens
// 'Find a source for Arweave records' with an 'Add <name> to the browser' row for each entry that lists the type, and 'Not now'
// last; Continue on an entry opens the install question of its site; a type no catalogue lists says so and adds nothing. A
// type a source gathers has no such row. The catalogue, its feed and the entry's site are served by the fixture gateway.
//
//   node scripts/build-e2e.mjs && node scripts/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-loading-find-one.test.ts
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import type { Integration } from '../../src/contracts/index.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { findChrome, waitFor } from '../support/smoke-helpers.mjs'
import { builtIn, describeBuiltIns, openIntegrations, installedRow, seedInstalled } from '../support/integrations-page-support.js'
import { answerQuestion, noNativeDialogs, questionGone, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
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

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const gaps = async (page: Page): Promise<string[]> => await page.locator(EMPTY).evaluateAll((rows) => rows.map((row) => (row as HTMLElement).dataset['recordType'] ?? ''))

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
        writeFileSync(join(dir, 'integrations', 'feeds', `${cid}.json`), feed)
      }
    })
    await stubNativeDialogs(app)
    const page = await openIntegrations(app, findChrome(app), '/loading')
    await page.waitForSelector(EMPTY)

    // The six sources keep their rows; the two types nobody gathers follow them, as rows that are not sources.
    expect(await page.locator(SOURCES).count()).toBe(6)
    expect(await gaps(page)).toEqual(['arw', 'magnet'])
    expect(await page.locator(`${EMPTY}[data-record-type="arw"]`).textContent()).toBe('ArweaveNo source yetFind one')
    expect(await page.locator(`${EMPTY}[data-record-type="magnet"]`).textContent()).toBe('TorrentNo source yetFind one')
    expect(await page.locator(`${EMPTY} .drag-grip, ${EMPTY} .segmented`).count()).toBe(0)
    expect(await page.locator(`${EMPTY}[data-record-type="arw"] .lo-find`).getAttribute('aria-label')).toBe('Find one for Arweave records')
    expect(await page.locator('.load-order > .lo-list > :last-child').getAttribute('data-record-type')).toBe('magnet')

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
    expect(await page.locator(SOURCES).count()).toBe(7)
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
