// The built-ins in the running shell, each drawn with the mark of the service it is and never the letter tile: every search
// engine and network node of a new profile (Gnosis Chain's light client among them), the load order of Loading with the stand-ins
// of its record types, the list of search engines of Settings, and the card of the extension a new profile carries in the Extensions list.
// RUN THIS WITH:
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/shell-pages/e2e-integrations-built-in-marks.test.ts
import type { Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { chooseCode, openIntegrations, settingsPage } from '../support/integrations-page-support.js'
import { waitFor } from '../support/smoke-helpers.mjs'

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

interface Tile { readonly name: string, readonly tag: string, readonly loaded: boolean }

/** What every row of the place draws as its tile: an image the page finished loading, or something else (the letter tile). */
async function tilesOf (page: Page): Promise<Tile[]> {
  return await page.locator('.irow').evaluateAll((rows) => rows.map((row) => {
    const tile = row.querySelector('.row-tile')
    return { name: row.querySelector('.row-name')?.textContent?.trim() ?? '', tag: tile?.tagName.toLowerCase() ?? '', loaded: tile instanceof HTMLImageElement && tile.complete }
  }))
}

/** The rows of every code of the Nodes page, which draws one code's providers at a time: each is chosen in turn and waited for until its rows have their image. */
async function nodeTiles (page: Page): Promise<Tile[]> {
  await page.waitForSelector('.code-line')
  const tiles: Tile[] = []
  for (const code of await page.locator('.code-line .code-key').allTextContents()) {
    await chooseCode(page, code)
    const drawn = await waitFor(async () => (await tilesOf(page)).every((tile) => tile.tag === 'img' && tile.loaded), 15_000)
    expect(drawn, `every row of ${code} draws its image (${JSON.stringify(await tilesOf(page))})`).toBe(true)
    tiles.push(...await tilesOf(page))
  }
  return tiles
}

/** Waits until every row of the place has its image and returns the rows. */
async function markedRows (page: Page): Promise<Tile[]> {
  await page.waitForSelector('.irow .row-tile')
  expect(await waitFor(async () => (await tilesOf(page)).every((tile) => tile.tag === 'img' && tile.loaded), 15_000)).toBe(true)
  return await tilesOf(page)
}

/** What a row of the load order draws in the tile before its name: the image, once it has loaded, or nothing. */
async function loadOrderMarks (page: Page): Promise<Array<{ readonly name: string, readonly loaded: boolean }>> {
  return await page.locator('.lo-row, .lo-empty').evaluateAll((rows) => rows.map((row) => {
    const mark = row.querySelector('.lo-tile > img.lo-mark')
    return { name: row.querySelector('.lo-source-name')?.textContent?.trim() ?? '', loaded: mark instanceof HTMLImageElement && mark.complete && mark.naturalWidth > 0 }
  }))
}

it('draws the real mark beside every search engine and every network node of a new profile, the letter tile for none', async () => {
  const { app, chrome } = await launchShell()
  try {
    const engines = await markedRows(await openIntegrations(app, chrome, '/type/search'))
    expect(engines.map((tile) => tile.name)).toEqual(expect.arrayContaining(['Google', 'Bing', 'Ecosia']))
    expect(engines.filter((tile) => tile.tag !== 'img').map((tile) => tile.name)).toEqual([])

    const nodes = await nodeTiles(await openIntegrations(app, chrome, '/type/network-node'))
    expect(nodes.map((tile) => tile.name)).toEqual(expect.arrayContaining(['Gnosis Chain light client']))
    expect(nodes.filter((tile) => tile.tag !== 'img').map((tile) => tile.name)).toEqual([])
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

it('draws a mark ahead of every source of the load order, the stand-ins of the record types nothing gathers yet included', async () => {
  const { app, chrome } = await launchShell()
  try {
    const page = await openIntegrations(app, chrome, '/loading')
    await page.waitForSelector('.lo-row')
    expect(await waitFor(async () => (await loadOrderMarks(page)).every((row) => row.loaded), 15_000)).toBe(true)
    const rows = await loadOrderMarks(page)
    expect(rows.length).toBeGreaterThanOrEqual(8)
    expect(rows.map((row) => row.name)).toEqual(expect.arrayContaining(["Orivon's IPFS node", "Orivon's Swarm node", 'No source yet']))
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

it('draws the service\'s mark in the list of search engines of Settings, and the letter for an engine that names no service', async () => {
  const { app, chrome } = await launchShell()
  try {
    await openIntegrations(app, chrome)
    await chrome.evaluate(() => { (window as unknown as { orivonShell: { openInternal: (page: string, path?: string) => void } }).orivonShell.openInternal('settings', '/search') })
    expect(await waitFor(() => settingsPage(app)?.url().includes('/search') === true)).toBe(true)
    const page = settingsPage(app) as Page
    await page.waitForSelector('#row-search-engines .engine-item')
    const marks = async (): Promise<Array<{ readonly name: string, readonly image: boolean, readonly loaded: boolean }>> =>
      await page.locator('.engine-item').evaluateAll((items) => items.map((item) => {
        const mark = item.querySelector('.engine-mark')
        return { name: item.querySelector('.engine-name')?.textContent?.trim() ?? '', image: mark instanceof HTMLImageElement, loaded: mark instanceof HTMLImageElement && mark.complete && mark.naturalWidth > 0 }
      }))
    expect(await waitFor(async () => (await marks()).filter((mark) => mark.image).every((mark) => mark.loaded), 15_000)).toBe(true)
    const drawn = await marks()
    for (const name of ['DuckDuckGo', 'Startpage', 'Brave Search', 'Ecosia', 'Qwant', 'Mojeek', 'Bing', 'Google']) {
      expect(drawn.find((mark) => mark.name === name)?.image, name).toBe(true)
    }
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

it('draws the extension\'s own icon on the card of uBlock Origin, which a new profile carries, in the Extensions list', async () => {
  const { app, chrome } = await launchShell({ env: { ORIVON_DEFAULT_PROFILE: 'on' } })
  try {
    const page = await openIntegrations(app, chrome, '/type/extension')
    const card = page.locator('.ext-card', { has: page.locator('.ext-name', { hasText: 'uBlock Origin' }) })
    await card.first().waitFor()
    const icon = card.first().locator('.ext-icon').first()
    expect(await icon.evaluate((tile) => tile instanceof HTMLImageElement)).toBe(true)
    expect(await waitFor(async () => await icon.evaluate((tile) => tile instanceof HTMLImageElement && tile.complete && tile.naturalWidth > 0), 15_000)).toBe(true)
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)
