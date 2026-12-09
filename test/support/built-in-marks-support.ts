// What the specs of the marks the built-ins are drawn with share: the tile every row of a place draws (an image the page finished loading, or
// the letter tile), the rows of every code of the Nodes page, and the marks ahead of the rows of the load order.
import type { Page } from 'playwright'
import { expect } from 'vitest'
import { chooseCode } from './integrations-page-support.js'
import { waitFor } from './smoke-helpers.mjs'

export interface Tile { readonly name: string, readonly tag: string, readonly loaded: boolean }

/** What every row of the place draws as its tile: an image the page finished loading, or something else (the letter tile). */
export async function tilesOf (page: Page): Promise<Tile[]> {
  return await page.locator('.irow').evaluateAll((rows) => rows.map((row) => {
    const tile = row.querySelector('.row-tile')
    return { name: row.querySelector('.row-name')?.textContent?.trim() ?? '', tag: tile?.tagName.toLowerCase() ?? '', loaded: tile instanceof HTMLImageElement && tile.complete }
  }))
}

/** The rows of every code of the Nodes page, which draws one code's providers at a time: each is chosen in turn and waited for until its rows have their image. */
export async function nodeTiles (page: Page): Promise<Tile[]> {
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
export async function markedRows (page: Page): Promise<Tile[]> {
  await page.waitForSelector('.irow .row-tile')
  expect(await waitFor(async () => (await tilesOf(page)).every((tile) => tile.tag === 'img' && tile.loaded), 15_000)).toBe(true)
  return await tilesOf(page)
}

/** What a row of the load order draws in the tile before its name: the image, once it has loaded, or nothing. */
export async function loadOrderMarks (page: Page): Promise<Array<{ readonly name: string, readonly loaded: boolean }>> {
  return await page.locator('.lo-row, .lo-empty').evaluateAll((rows) => rows.map((row) => {
    const mark = row.querySelector('.lo-tile > img.lo-mark')
    return { name: row.querySelector('.lo-source-name')?.textContent?.trim() ?? '', loaded: mark instanceof HTMLImageElement && mark.complete && mark.naturalWidth > 0 }
  }))
}
