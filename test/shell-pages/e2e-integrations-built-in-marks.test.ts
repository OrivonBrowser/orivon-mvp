// The built-in rows of Integrations in the running shell, each drawn with the mark of the service it is and never the letter
// tile: every search engine on a new profile, and every network node with the Gnosis Chain light client among them.
// RUN THIS WITH:
//   node scripts/build-e2e.mjs && node scripts/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/shell-pages/e2e-integrations-built-in-marks.test.ts
import type { Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { openIntegrations } from '../support/integrations-page-support.js'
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

/** Waits until every row of the place has its image and returns the rows. */
async function markedRows (page: Page): Promise<Tile[]> {
  await page.waitForSelector('.irow .row-tile')
  expect(await waitFor(async () => (await tilesOf(page)).every((tile) => tile.tag === 'img' && tile.loaded), 15_000)).toBe(true)
  return await tilesOf(page)
}

it('draws the real mark beside every search engine and every network node of a new profile, the letter tile for none', async () => {
  const { app, chrome } = await launchShell()
  try {
    const engines = await markedRows(await openIntegrations(app, chrome, '/type/search'))
    expect(engines.map((tile) => tile.name)).toEqual(expect.arrayContaining(['Google', 'Bing', 'Ecosia']))
    expect(engines.filter((tile) => tile.tag !== 'img').map((tile) => tile.name)).toEqual([])

    const nodes = await markedRows(await openIntegrations(app, chrome, '/type/network-node'))
    expect(nodes.map((tile) => tile.name)).toEqual(expect.arrayContaining(['Gnosis Chain light client']))
    expect(nodes.filter((tile) => tile.tag !== 'img').map((tile) => tile.name)).toEqual([])
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)
