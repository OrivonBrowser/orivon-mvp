// The new tab's featured apps, driven with the pointer and the keyboard as a person would: an app goes from the dock to any place of Home, the one in its
// way steps aside, one app on another makes a folder, Remove takes a thing off and Undo puts it back, All apps has no search box and gives its apps to Home,
// and all of it is there after the browser was closed and in every other new tab.
import { readFileSync } from 'node:fs'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { FeaturedEntry } from '../../src/renderer/newtab/featured-model.js'
import { assertNoElectronSurvivors, closeElectron, profileDirOf } from '../support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { waitFor } from '../support/smoke-helpers.mjs'

interface Kept { dock: Array<{ app?: string, name?: string, apps?: string[] }> | null, home: Array<{ app?: string, name?: string, apps?: string[], x: number, y: number }>, hidden: string[] }
type Point = readonly [number, number]

const FEATURED = JSON.parse(readFileSync('src/renderer/newtab/featured/featured.json', 'utf8')) as FeaturedEntry[]
const IN_DOCK = FEATURED.filter((entry) => entry.dock !== undefined).sort((a, b) => (a.dock ?? 0) - (b.dock ?? 0)).map((entry) => entry.id)
const [A, B, C, D, E] = IN_DOCK as [string, string, string, string, string]
/** Two apps that are in All apps alone. */
const [X, Y] = FEATURED.filter((entry) => entry.dock === undefined).map((entry) => entry.id) as [string, string]

let app: ElectronApplication
let chrome: Page
let page: Page
let dir = ''

const newTabs = (): Page[] => app.windows().filter((w) => w.url().includes('/newtab/') && !w.isClosed())
const ready = async (): Promise<void> => {
  expect(await waitFor(() => newTabs().length > 0)).toBe(true)
  page = newTabs()[0] as Page
  await page.waitForSelector('html[data-settled="1"]')
  await app.evaluate(({ BaseWindow }) => { BaseWindow.getAllWindows()[0]?.setContentSize(1360, 860) })
  expect(await waitFor(async () => await page.evaluate(() => innerWidth) >= 1200)).toBe(true)
}

beforeAll(async () => {
  ({ app, chrome } = await launchShell())
  dir = profileDirOf(app) as string
  await ready()
}, 120_000)
afterAll(async () => {
  await closeElectron(app)
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const kept = async (): Promise<Kept> => await page.evaluate(async () => await (window as unknown as { orivonNewTab: { getFeatured: () => Promise<Kept> } }).orivonNewTab.getFeatured())
const onHome = async (id: string): Promise<[number, number] | null> => { const item = (await kept()).home.find((each) => each.app === id); return item === undefined ? null : [item.x, item.y] }
/** Puts the page in a known arrangement, as another new tab's change does. */
async function arrange (arrangement: Kept): Promise<void> {
  await page.evaluate((sent) => { (window as unknown as { orivonNewTab: { arrangeFeatured: (sent: unknown) => void } }).orivonNewTab.arrangeFeatured(sent) }, arrangement)
  const ids = arrangement.home.map((item) => item.app ?? item.name ?? '').sort()
  expect(await waitFor(async () => JSON.stringify((await page.locator('.home-cell .app-tile').evaluateAll((tiles) => tiles.map((tile) => (tile as HTMLElement).dataset['app'] ?? tile.querySelector('.app-name')?.textContent ?? ''))).sort()) === JSON.stringify(ids))).toBe(true)
}

interface Shape { left: number, top: number, width: number, height: number, half: number, rows: number }
const shape = async (): Promise<Shape> => await page.evaluate(() => {
  const grid = document.querySelector('#home-grid') as HTMLElement
  const box = grid.getBoundingClientRect()
  const [width, height] = ['--cell-width', '--cell-height'].map((name) => Number.parseFloat(grid.style.getPropertyValue(name))) as [number, number]
  return { left: box.left, top: box.top, width, height, half: Math.round(box.width / width / 2), rows: Math.round(box.height / height) }
})
/** The middle of the icon in a cell of Home. */
async function cell (x: number, y: number): Promise<Point> {
  const grid = await shape()
  return [grid.left + (x + grid.half + 0.5) * grid.width, grid.top + y * grid.height + 33]
}
async function iconOf (selector: string): Promise<Point> {
  const box = await page.locator(selector).first().locator('.app-icon, .folder-icon').first().boundingBox()
  if (box === null) throw new Error(`${selector} is not drawn`)
  return [box.x + box.width / 2, box.y + box.height / 2]
}

/** Presses on a thing, carries it to where `to` says once it is held, and lets it go there after `until` is so. */
async function carry (from: string, to: () => Promise<Point>, until?: () => Promise<boolean>, drop = true): Promise<void> {
  const [x, y] = await iconOf(from)
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + 8, y - 8, { steps: 4 })
  expect(await page.locator('#desk.holding').count(), 'the thing is held').toBe(1)
  const [atX, atY] = await to()
  await page.mouse.move(atX, atY, { steps: 12 })
  if (until !== undefined) expect(await waitFor(until, 5_000), 'what should happen while it is held').toBe(true)
  if (!drop) return
  await page.mouse.up()
  expect(await waitFor(async () => await page.locator('.held').count() === 0), 'nothing is held any more').toBe(true)
}
const inDock = (id: string): string => `#dock [data-app="${id}"]`
const atHome = (id: string): string => `#home-grid [data-app="${id}"]`
const names = async (): Promise<string[]> => await page.locator('.screen-name[aria-current]').allInnerTexts()

it('takes an app from the dock to any place of Home: the corners, and beside the search box', async () => {
  const { half, rows } = await shape()
  const places: Array<[string, number, number]> = [[A, -half, 0], [B, half - 1, 0], [C, -half, rows - 1], [D, half - 1, rows - 1]]
  for (const [id, x, y] of places) {
    await carry(inDock(id), async () => await cell(x, y))
    expect(await onHome(id), id).toEqual([x, y])
    expect(await page.locator(inDock(id)).count(), 'it moved, and was not copied').toBe(0)
  }
  expect(newTabs().length, 'a drag opens nothing').toBe(1)
}, QA_TEST_TIMEOUT_MS)

it('lands beside the search box when let go over it', async () => {
  await carry(atHome(A), async () => { const box = await page.locator('#search-form').boundingBox(); return [box!.x + box!.width / 2, box!.y + 20] })
  const overlaps = await page.evaluate((id) => {
    const [tile, form] = [`#home-grid [data-app="${id}"]`, '#search-form'].map((each) => (document.querySelector(each) as HTMLElement).getBoundingClientRect()) as [DOMRect, DOMRect]
    return tile.left < form.right && form.left < tile.right && tile.top < form.bottom && form.top < tile.bottom
  }, A)
  expect(overlaps).toBe(false)
}, QA_TEST_TIMEOUT_MS)

it('has the app in the way step aside, and only when the other is held there', async () => {
  await arrange({ dock: [{ app: C }], home: [{ app: A, x: 1, y: 4 }, { app: B, x: -3, y: 4 }], hidden: [] })
  const { width } = await shape()
  const beside = async (): Promise<Point> => { const [x, y] = await cell(1, 4); return [x + width * 0.42, y + 18] }
  const was = await iconOf(atHome(A))
  await carry(atHome(B), beside, async () => { const now = await iconOf(atHome(A)); return Math.hypot(now[0] - was[0], now[1] - was[1]) > 60 })
  expect(await onHome(B)).toEqual([1, 4])
  const moved = await onHome(A) as [number, number]
  expect(moved).not.toEqual([1, 4])
  expect(Math.abs(moved[0] - 1) + Math.abs(moved[1] - 4), 'it went no further than it had to').toBe(1)
}, QA_TEST_TIMEOUT_MS)

it('makes a folder of one app on another, opens it, renames it, and is an app again when one is left', async () => {
  await arrange({ dock: [{ app: C }, { app: D }], home: [{ app: A, x: 0, y: 4 }, { app: B, x: 3, y: 4 }], hidden: [] })
  await carry(atHome(B), async () => await iconOf(atHome(A)))
  expect((await kept()).home).toMatchObject([{ apps: [A, B], x: 0, y: 4 }])
  await carry(inDock(C), async () => await iconOf('#home-grid [data-folder]'))
  expect((await kept()).home[0]?.apps).toEqual([A, B, C])

  await page.locator('#home-grid [data-folder]').click()
  expect(await page.locator('#folder .app-tile').count()).toBe(3)
  await page.locator('.folder-name').fill('Mine')
  await page.keyboard.press('Enter')
  expect(await waitFor(async () => (await kept()).home[0]?.name === 'Mine')).toBe(true)

  for (const id of [B, C]) {
    await page.locator('#home-grid [data-folder]').click()
    await page.locator('#folder .app-tile').first().waitFor()
    await carry(`#folder [data-app="${id}"]`, async () => await cell(id === B ? -4 : -5, 4))
  }
  expect((await kept()).home.map((item) => [item.app, item.x]).sort()).toEqual([[A, 0], [B, -4], [C, -5]].sort())
}, QA_TEST_TIMEOUT_MS)

it('takes a thing off with Remove, and Undo puts it back; Escape while it is held changes nothing', async () => {
  await arrange({ dock: [{ app: C }], home: [{ app: A, x: 2, y: 4 }], hidden: [] })
  await carry(atHome(A), async () => { const box = await page.locator('#remove-place').boundingBox(); return [box!.x + box!.width / 2, box!.y + box!.height / 2] })
  expect(await onHome(A)).toBeNull()
  await page.locator('.said-undo').click()
  expect(await waitFor(async () => await onHome(A) !== null)).toBe(true)
  expect(await onHome(A)).toEqual([2, 4])

  await carry(atHome(A), async () => await cell(-4, 3), undefined, false)
  await page.keyboard.press('Escape')
  await page.mouse.up()
  expect(await onHome(A)).toEqual([2, 4])
  expect(await waitFor(async () => await page.locator('.held').count() === 0)).toBe(true)
}, QA_TEST_TIMEOUT_MS)

it('orders the dock, keeps an app dropped on it, and makes a folder there', async () => {
  await arrange({ dock: [{ app: A }, { app: B }, { app: C }], home: [{ app: D, x: 0, y: 4 }], hidden: [] })
  await carry(inDock(A), async () => { const [x, y] = await iconOf(inDock(C)); return [x + 30, y] })
  expect((await kept()).dock?.map((item) => item.app)).toEqual([B, C, A])
  await carry(atHome(D), async () => { const [x, y] = await iconOf(inDock(B)); return [x - 34, y] })
  expect((await kept()).dock?.map((item) => item.app)).toEqual([D, B, C, A])
  expect(await onHome(D)).toBeNull()
  // Held over an app of the dock for a moment, it joins it.
  await carry(inDock(A), async () => await iconOf(inDock(B)), async () => await page.locator('#dock .joining').count() === 1)
  expect((await kept()).dock?.find((item) => item.apps !== undefined)?.apps).toEqual([B, A])
}, QA_TEST_TIMEOUT_MS)

it('shows every app beside Home with no search box, and takes one from there to Home', async () => {
  await arrange({ dock: [{ app: C }], home: [], hidden: [] })
  await page.locator('.screen-name[data-name="All apps"]').click()
  expect(await waitFor(async () => (await names()).join().startsWith('All apps'))).toBe(true)
  expect(await waitFor(async () => await page.evaluate(() => (document.querySelector('#search-form') as HTMLElement).getBoundingClientRect().right <= 0)), 'the search box is not on the screen').toBe(true)
  const shown = await page.locator('.apps-screen .app-tile').evaluateAll((tiles) => tiles.map((tile) => (tile as HTMLElement).dataset['app']))
  expect(new Set(shown)).toEqual(new Set(FEATURED.map((entry) => entry.id)))

  const first = await page.locator('.apps-screen:not([inert]) .app-tile').first().getAttribute('data-app') as string
  // Once it is held the screens go back to Home by themselves; only then is there a place to take it to.
  const home = async (): Promise<Point> => {
    expect(await waitFor(async () => await page.locator('#home-screen').evaluate((screen) => Math.abs(screen.getBoundingClientRect().left) < 1)), 'Home is in front').toBe(true)
    return await cell(-2, 4)
  }
  await carry(`.apps-screen:not([inert]) [data-app="${first}"]`, home)
  expect(await names()).toEqual(['Home'])
  expect(await onHome(first)).toEqual([-2, 4])
}, QA_TEST_TIMEOUT_MS)

it('opens the list of every app from the dock, finds one by typing, and keeps one in the dock', async () => {
  await arrange({ dock: [{ app: C }], home: [], hidden: [] })
  await page.locator('#dock .dock-all').click()
  await page.locator('.all-apps.open').waitFor()
  expect(new Set(await page.locator('#all-apps .app-row').evaluateAll((rows) => rows.map((row) => (row as HTMLElement).dataset['app'])))).toEqual(new Set(FEATURED.map((entry) => entry.id)))
  expect(await page.locator('.all-apps-find').isVisible()).toBe(false)
  const wanted = FEATURED.find((entry) => entry.id === X) as FeaturedEntry
  await page.keyboard.type(wanted.name.toLowerCase())
  expect(await waitFor(async () => await page.locator('#all-apps .app-row').first().getAttribute('data-app') === X)).toBe(true)
  await page.locator('#all-apps .app-line').first().hover()
  await page.locator('#all-apps .app-pin').first().click()
  expect((await kept()).dock?.map((item) => item.app)).toEqual([C, X])
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  expect(await waitFor(async () => await page.locator('.all-apps.open').count() === 0)).toBe(true)
}, QA_TEST_TIMEOUT_MS)

it('hides an app everywhere from its menu, and All apps brings it back', async () => {
  await arrange({ dock: [{ app: C }, { app: E }], home: [{ app: E, x: 1, y: 4 }], hidden: [] })
  await page.locator(atHome(E)).click({ button: 'right' })
  await page.locator('#app-menu [data-choice="hide"]').click()
  expect(await waitFor(async () => await page.locator(`:is(#dock, #home-grid, .apps-screen) [data-app="${E}"]`).count() === 0)).toBe(true)
  expect((await kept()).hidden).toEqual([E])
  await page.locator('#dock .dock-all').click()
  await page.locator('.all-apps-hidden').click()
  expect(await waitFor(async () => await page.locator(`.apps-screen [data-app="${E}"]`).count() > 0)).toBe(true)
  await page.keyboard.press('Escape')
}, QA_TEST_TIMEOUT_MS)

it('opens the menu of an app on a long press, which opens nothing, and moves the app with the keyboard', async () => {
  await arrange({ dock: [{ app: C }], home: [{ app: A, x: 1, y: 4 }], hidden: [] })
  const [x, y] = await iconOf(atHome(A))
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.locator('#app-menu').waitFor()
  await page.mouse.up()
  expect(await page.locator('#app-menu').isVisible()).toBe(true)
  expect(newTabs().length, 'the app did not open').toBe(1)
  await page.locator('#app-menu [data-choice="move"]').press('Enter')
  for (const key of ['ArrowLeft', 'ArrowLeft', 'ArrowDown', 'Enter']) await page.keyboard.press(key)
  expect(await onHome(A)).toEqual([-1, 5])
}, QA_TEST_TIMEOUT_MS)

it('shows a change in another new tab, and all of it after the browser was closed', async () => {
  const arrangement: Kept = { dock: [{ app: C }, { name: 'Two', apps: [D, E] }], home: [{ app: A, x: -6, y: 0 }, { app: Y, x: 4, y: 5 }], hidden: [B] }
  await chrome.locator('#new-tab').click()
  expect(await waitFor(() => newTabs().length === 2)).toBe(true)
  const other = newTabs().find((each) => each !== page) as Page
  await other.waitForSelector('html[data-settled="1"]')
  await page.evaluate((sent) => { (window as unknown as { orivonNewTab: { arrangeFeatured: (sent: unknown) => void } }).orivonNewTab.arrangeFeatured(sent) }, arrangement)
  expect(await waitFor(async () => await other.locator(atHome(Y)).count() === 1 && await other.locator('#dock [data-folder]').count() === 1)).toBe(true)

  await closeElectron(app, { keepProfile: true });
  ({ app, chrome } = await launchShell({ reuseProfile: dir }))
  await ready()
  expect(await kept()).toMatchObject(arrangement)
  expect(await page.locator('.home-cell').count()).toBe(2)
}, 2 * QA_TEST_TIMEOUT_MS)

it('holds everything in a narrow window, beside a side panel say: nothing sticks out, and what Home holds stands apart', async () => {
  await arrange({ dock: [C, D, E].map((id) => ({ app: id })), home: [{ app: A, x: -6, y: 0 }, { app: B, x: 5, y: 6 }], hidden: [] })
  const sizes = await app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows()[0]?.getContentSize() ?? [1360, 860]) as [number, number]
  const resize = async (width: number, height: number): Promise<void> => { await app.evaluate(({ BaseWindow }, size) => { const window = BaseWindow.getAllWindows()[0]; window?.setMinimumSize(1, 1); window?.setContentSize(size[0], size[1]) }, [width, height] as [number, number]) }
  try {
    await resize(500, 640)
    expect(await waitFor(async () => await page.evaluate(() => innerWidth) < 640)).toBe(true)
    const wrong = async (): Promise<string[]> => await page.evaluate(() => {
      const boxes = [...document.querySelectorAll<HTMLElement>('#search-form, .brand, #dock, .home-cell .app-tile')].map((each) => ({ what: each.id || each.dataset['app'] || each.className, box: each.getBoundingClientRect() }))
      const out = boxes.filter(({ box }) => box.left < 0 || box.right > innerWidth || box.bottom > innerHeight).map(({ what }) => `${what} sticks out`)
      const over = boxes.flatMap((a, index) => boxes.slice(index + 1).filter((b) => a.box.left < b.box.right - 1 && b.box.left < a.box.right - 1 && a.box.top < b.box.bottom - 1 && b.box.top < a.box.bottom - 1).map((b) => `${a.what} over ${b.what}`))
      return [...out, ...over]
    })
    expect(await waitFor(async () => (await wrong()).length === 0), (await wrong()).join(', ')).toBe(true)
    expect(await page.locator('.home-cell').count()).toBe(2)
  } finally {
    await resize(sizes[0], sizes[1])
  }
  // Nothing was moved for good: in the window as it was they are where they were.
  expect((await kept()).home.map((item) => [item.app, item.x, item.y])).toEqual([[A, -6, 0], [B, 5, 6]])
}, QA_TEST_TIMEOUT_MS)

it('opens an app in this tab, and with Ctrl in a new one behind it', async () => {
  const before = await chrome.locator('.tab').count()
  await page.locator(atHome(A)).click({ modifiers: ['Control'] })
  expect(await waitFor(async () => await chrome.locator('.tab').count() === before + 1)).toBe(true)
  expect(page.isClosed() || !page.url().includes('/newtab/'), 'this tab is still the new tab').toBe(false)
  await page.locator(atHome(A)).click()
  const host = new URL((FEATURED.find((entry) => entry.id === A) as FeaturedEntry).url).host
  expect(await waitFor(async () => (await chrome.locator('#address').inputValue()).includes(host))).toBe(true)
}, QA_TEST_TIMEOUT_MS)
