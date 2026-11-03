// Widgets on Orivon's own new tab, in the real shell. Under Featured the new tab has a "Widgets" row: while the person added none it
// says how to add one; a widget they add (here through the developer-only hook, since a loopback site's manifest cannot be read;
// the question that adds one from a site's popover is e2e-widget-add.test.ts) appears at once in a cell with its name and its site,
// and the widget's own page is laid as a view directly over the empty place in that cell, in the cell's rectangle, running as its
// site. A second widget takes the other column. The cell's menu moves a widget one place down or up and removes it: the views follow
// the cells (also when the page scrolls or the window is resized), and a removed widget's view is closed and its row is gone from the registry. The page can name no row but a widget, and
// the views end with the page. Compositing cannot be seen under xvfb, so the spec reads the window's children in stacking order and
// their bounds. The site is the fixture of test/apps/integrations/widget-fixture/.
//
//   node scripts/build-e2e.mjs && node scripts/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-dashboard-widgets.test.ts
import { createServer } from 'node:http'
import type { Server } from 'node:http'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS, visit } from '../support/qa-helpers.js'
import { noNativeDialogs, stubNativeDialogs } from '../support/question-support.js'
import { activeTabInfo, waitFor } from '../support/smoke-helpers.mjs'
import { registerBareSite, startAppServer } from './use-support.js'
import type { AppServer } from './use-support.js'
import { CLOCK, WEATHER, addWidget, addressesStarting, clipped, inContents, stackOf, widgetSiteRoutes } from './widget-support.js'
import type { Box } from './widget-support.js'

const EMPTY_WORDS = "No widgets yet. Web3sites can offer widgets: add one from the site's info panel."

let app: ElectronApplication
let chrome: Page
let widgetSite: AppServer
let other: AppServer
/** A loopback site that answers every request with 204: a navigation to it never commits. */
let nothing: { origin: string, server: Server }
/** The address of the new tab's own page, which is also the address of its view in the window. */
let tabAt = ''

const prefix = (): string => `${widgetSite.origin}/widgets/`
const weatherId = (): string => `${widgetSite.origin}#widget:weather`
const clockId = (): string => `${widgetSite.origin}#widget:clock`

beforeAll(async () => {
  const launched = await launchShell()
  app = launched.app
  chrome = launched.chrome
  await stubNativeDialogs(app)
  widgetSite = await startAppServer(widgetSiteRoutes())
  other = await startAppServer()
  const server = createServer((_request, response) => { response.writeHead(204).end() })
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  nothing = { origin: `http://127.0.0.1:${String((server.address() as { port: number }).port)}`, server }
  await registerBareSite(app, widgetSite.origin, 'app.orivon.widgets.site')
}, 120_000)

afterAll(async () => {
  await app.close().catch(() => {})
  await Promise.all([widgetSite, other].map(async (server) => { await server.close() }))
  nothing.server.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** The page of the new tab in front: a page of a tab behind has the same address and is not painted. */
async function shownNewTab (): Promise<Page | undefined> {
  for (const page of app.windows()) {
    if (!page.url().includes('/newtab/')) continue
    const shown = await page.evaluate(() => document.visibilityState === 'visible' && document.documentElement.dataset['settled'] === '1').catch(() => false)
    if (shown) return page
  }
  return undefined
}

async function newTab (): Promise<Page> {
  let found: Page | undefined
  expect(await waitFor(async () => { found = await shownNewTab(); return found !== undefined }, 30_000), 'the new tab is shown and has drawn its rows').toBe(true)
  return found as Page
}

interface Cell { id: string, title: string, origin: string, menuShown: boolean, up: boolean, down: boolean, body: Box }

/** The cells of the Widgets row in the order the page draws them. */
async function cells (page: Page): Promise<Cell[]> {
  return await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('#widgets-grid .widget')].map((cell) => {
    const rect = cell.querySelector<HTMLElement>('.widget-body')!.getBoundingClientRect()
    return {
      id: cell.dataset['id'] ?? '',
      title: cell.querySelector('.widget-title')?.textContent ?? '',
      origin: cell.querySelector('.widget-origin')?.textContent ?? '',
      menuShown: !cell.querySelector<HTMLElement>('.widget-menu')!.hidden,
      up: !cell.querySelector<HTMLButtonElement>('[data-act="up"]')!.disabled,
      down: !cell.querySelector<HTMLButtonElement>('[data-act="down"]')!.disabled,
      body: { x: rect.left, y: rect.top, width: rect.width, height: rect.height }
    }
  }))
}

const titles = async (page: Page): Promise<string[]> => (await cells(page)).map((cell) => cell.title)

async function waitForCells (page: Page, expected: readonly string[], why: string): Promise<void> {
  let seen: string[] = []
  const matched = await waitFor(async () => { seen = await titles(page); return JSON.stringify(seen) === JSON.stringify(expected) }, 20_000)
  expect(matched, `${why} (last seen ${JSON.stringify(seen)})`).toBe(true)
}

/** The rows of the registry that are widgets, in the order it keeps them. */
async function widgetRows (): Promise<string[]> {
  return await app.evaluate(() => ((globalThis as unknown as { __orivonDevIntegrations: { entries: () => Array<{ id: string, widget?: unknown }> } }).__orivonDevIntegrations.entries()).filter((entry) => entry.widget !== undefined).map((entry) => entry.id))
}

/** Waits until each cell that lies in the tab's area has a widget view (found by the widget's address) on its place, directly over the tab, and no other view is there. */
async function viewsFollowCells (page: Page, why: string): Promise<void> {
  let last = ''
  const matched = await waitFor(async () => {
    const stack = await stackOf(app, tabAt, prefix())
    const now = await cells(page)
    if (stack.tab === undefined) { last = 'the new tab is not in the window'; return false }
    const shown = now.flatMap((cell) => { const want = clipped(stack.tab as Box, cell.body); return want === null ? [] : [{ cell, want }] })
    if (stack.widgets.length !== shown.length) { last = `${String(stack.widgets.length)} views for ${String(shown.length)} cells in view`; return false }
    const directlyOver = stack.widgets.every((index, place) => index === stack.tabIndex + 1 + place)
    const found = shown.map(({ cell, want }) => {
      const view = stack.widgets.map((index) => stack.views[index]!).find((each) => each.url.endsWith(`/widgets/${cell.id.split('#widget:')[1] ?? ''}.html`))
      return { id: cell.id, got: view?.bounds ?? null, want }
    })
    last = JSON.stringify(found)
    return directlyOver && found.every((each) => each.got !== null && JSON.stringify(each.got) === JSON.stringify(each.want))
  }, 20_000)
  expect(matched, `${why}: each widget view is its cell's place, directly over the tab (${last})`).toBe(true)
}

/** The page addresses of the live widget views, sorted. */
async function widgetPages (): Promise<string[]> {
  return (await addressesStarting(app, prefix())).sort()
}

async function pressMenu (page: Page, id: string, act: 'up' | 'down' | 'remove'): Promise<void> {
  const cell = page.locator(`#widgets-grid .widget[data-id="${id}"]`)
  await cell.locator('.widget-menu-button').click()
  await cell.locator('.widget-menu:not([hidden])').waitFor()
  await cell.locator(`[data-act="${act}"]`).click()
}

it('[app:new-tab-shows-added-widgets] the new tab says how to add a widget while there are none', async () => {
  const page = await newTab()
  tabAt = await page.evaluate(() => location.href)
  expect(await page.locator('#widgets-section').isVisible()).toBe(true)
  expect(await page.locator('#widgets-section .tile-section-title').textContent()).toBe('Widgets')
  expect(await page.locator('#widgets-empty').textContent()).toBe(EMPTY_WORDS)
  expect(await page.locator('#widgets-empty').isVisible()).toBe(true)
  expect(await cells(page)).toEqual([])
  const featured = await page.locator('#featured-section').boundingBox()
  const widgets = await page.locator('#widgets-section').boundingBox()
  expect(widgets!.y, 'the Widgets row lies under Featured').toBeGreaterThan(featured!.y + featured!.height - 1)
  expect((await stackOf(app, tabAt, prefix())).widgets).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('[app:new-tab-shows-added-widgets] a widget the person adds appears in a cell with its name and site, and its page is laid over the cell\'s place', async () => {
  const page = await newTab()
  expect(await addWidget(app, widgetSite.origin, WEATHER)).toBe(true)
  await waitForCells(page, ['Weather'], 'the open new tab draws the widget that was added')
  const [cell] = await cells(page)
  expect(cell?.origin, 'the cell names the site').toBe(new URL(widgetSite.origin).host)
  expect(cell?.id).toBe(weatherId())
  expect(await page.locator('#widgets-empty').isVisible(), 'the words about adding one are gone').toBe(false)
  expect(cell?.body.height, 'the place is as tall as the widget asks, or the usual').toBeGreaterThanOrEqual(180)
  await viewsFollowCells(page, 'one widget')
  const stack = await stackOf(app, tabAt, prefix())
  expect(stack.views[stack.widgets[0]!]!.bounds.width, 'the view fills the cell\'s place').toBe(Math.round(cell!.body.width))
  expect(await waitFor(async () => await inContents(app, prefix(), 'document.body.dataset.orivon') === 'object', 20_000), 'the widget page ran with the bridge any Web3site gets').toBe(true)
  expect(await widgetPages()).toEqual([`${widgetSite.origin}/widgets/weather.html`])
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('[app:new-tab-shows-added-widgets] a second widget takes the other column, and each view sits over its own cell', async () => {
  const page = await newTab()
  expect(await addWidget(app, widgetSite.origin, CLOCK)).toBe(true)
  await waitForCells(page, ['Weather', 'Clock'], 'the second widget is drawn after the first')
  const [first, second] = await cells(page)
  expect(second!.body.x, 'the second cell is in the other column').toBeGreaterThan(first!.body.x + first!.body.width)
  expect(Math.round(second!.body.y)).toBe(Math.round(first!.body.y))
  await viewsFollowCells(page, 'two widgets')
  await waitFor(async () => (await widgetPages()).length === 2, 20_000)
  expect(await widgetPages()).toEqual([`${widgetSite.origin}/widgets/clock.html`, `${widgetSite.origin}/widgets/weather.html`])
}, QA_TEST_TIMEOUT_MS)

it('[app:new-tab-shows-added-widgets] a new tab that carries a tunnel choice shows its widgets through it, also a choice taken after they were placed', async () => {
  const page = await newTab()
  const onDefaultSession = async (): Promise<boolean[]> => await app.evaluate(({ webContents, session }, part) =>
    webContents.getAllWebContents().filter((contents) => !contents.isDestroyed() && contents.getURL().startsWith(part)).map((contents) => contents.session === session.defaultSession), prefix())
  const give = async (choice: string | null): Promise<void> => {
    const tabId = (await activeTabInfo(chrome)).activeId as string
    const done = await app.evaluate((_electron, [id, value]) => (globalThis as unknown as { __orivonDevTabTunnel?: { set: (tab: string, choice: string | null) => boolean } }).__orivonDevTabTunnel?.set(id as string, value as string | null), [tabId, choice])
    expect(done, 'the test seam found the tab').toBe(true)
  }
  expect(await onDefaultSession(), 'with no choice both widgets run in their site\'s ordinary session').toEqual([true, true])
  await give('direct')
  expect(await waitFor(async () => { const now = await onDefaultSession(); return now.length === 2 && now.every((isDefault) => !isDefault) }, 20_000), 'both widgets run in the session of the tab\'s choice').toBe(true)
  await viewsFollowCells(page, 'after the tab took a choice')
  await give(null)
  expect(await waitFor(async () => { const now = await onDefaultSession(); return now.length === 2 && now.every((isDefault) => isDefault) }, 20_000), 'taking the choice away puts them back').toBe(true)
  await viewsFollowCells(page, 'after the choice was taken away')
}, QA_TEST_TIMEOUT_MS)

it('[app:new-tab-shows-added-widgets] the cell\'s menu moves a widget down and up, and the views and the registry follow', async () => {
  const page = await newTab()
  const before = await cells(page)
  expect(before.map((cell) => [cell.title, cell.up, cell.down]), 'the first cannot move up and the last cannot move down').toEqual([['Weather', false, true], ['Clock', true, false]])
  expect(before.every((cell) => !cell.menuShown), 'no menu is open').toBe(true)

  await pressMenu(page, weatherId(), 'down')
  await waitForCells(page, ['Clock', 'Weather'], 'Move down puts the widget after the next one')
  expect(await widgetRows(), 'the registry keeps the new order').toEqual([clockId(), weatherId()])
  expect((await cells(page)).every((cell) => !cell.menuShown), 'the menu closed with the choice').toBe(true)
  await viewsFollowCells(page, 'after Move down')
  expect(await page.evaluate(() => document.activeElement?.className ?? ''), 'the keyboard is on the moved widget\'s menu button').toBe('widget-menu-button')

  await pressMenu(page, weatherId(), 'up')
  await waitForCells(page, ['Weather', 'Clock'], 'Move up puts it back')
  expect(await widgetRows()).toEqual([weatherId(), clockId()])
  await viewsFollowCells(page, 'after Move up')
}, QA_TEST_TIMEOUT_MS)

it('[app:new-tab-shows-added-widgets] the views follow the cells when the page scrolls and when the window is resized', async () => {
  const page = await newTab()
  const original = await app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows()[0]?.getSize() ?? [1280, 800])
  const resize = async (width: number, height: number): Promise<void> => { await app.evaluate(({ BaseWindow }, size) => { BaseWindow.getAllWindows()[0]?.setSize(size[0]!, size[1]!) }, [width, height]) }
  try {
    await resize(900, 520)
    await viewsFollowCells(page, 'after the window got short')
    expect(await waitFor(async () => await page.evaluate(() => { window.scrollTo(0, document.documentElement.scrollHeight); return window.scrollY }) > 0, 10_000), 'the page can scroll').toBe(true)
    await viewsFollowCells(page, 'after scrolling')
    expect((await stackOf(app, tabAt, prefix())).widgets.length, 'scrolling brought a widget into the area').toBeGreaterThan(0)
    await resize(560, 520)
    expect(await waitFor(async () => (await cells(page)).length === 2 && (await cells(page))[1]!.body.y > (await cells(page))[0]!.body.y, 10_000), 'under 600 px the cells are in one column').toBe(true)
    await viewsFollowCells(page, 'in one column')
  } finally {
    await resize(original[0]!, original[1]!)
  }
  await viewsFollowCells(page, 'after the window got its size back')
}, QA_TEST_TIMEOUT_MS)

it('[app:new-tab-shows-added-widgets] a navigation that never commits leaves the new tab, and its widget views, in place', async () => {
  const page = await newTab()
  await page.evaluate((url) => { (window as unknown as { orivonNewTab: { navigate: (input: string) => void } }).orivonNewTab.navigate(url) }, `${nothing.origin}/nothing`)
  await new Promise((resolve) => setTimeout(resolve, 1500))
  expect(await titles(page), 'the new tab is still there with its cells').toEqual(['Weather', 'Clock'])
  await viewsFollowCells(page, 'after a navigation answered 204')
}, QA_TEST_TIMEOUT_MS)

it('[app:new-tab-shows-added-widgets] the menu opens along the header, closes with Escape and with a press elsewhere', async () => {
  const page = await newTab()
  const cell = page.locator(`#widgets-grid .widget[data-id="${weatherId()}"]`)
  await cell.locator('.widget-menu-button').click()
  expect(await cell.locator('.widget-menu').isVisible()).toBe(true)
  expect(await cell.locator('.widget-menu-button').getAttribute('aria-expanded')).toBe('true')
  const head = await cell.locator('.widget-head').boundingBox()
  const menu = await cell.locator('.widget-menu').boundingBox()
  const body = (await cells(page))[0]!.body
  expect(menu!.y + menu!.height, 'the menu stays above the place the view lies over').toBeLessThanOrEqual(body.y)
  expect(menu!.x).toBeGreaterThanOrEqual(head!.x - 1)
  await page.keyboard.press('Escape')
  expect(await cell.locator('.widget-menu').isVisible()).toBe(false)
  expect(await cell.locator('.widget-menu-button').getAttribute('aria-expanded')).toBe('false')
  await cell.locator('.widget-menu-button').click()
  await page.locator('.wordmark').click()
  expect(await cell.locator('.widget-menu').isVisible(), 'a press elsewhere closes it').toBe(false)
}, QA_TEST_TIMEOUT_MS)

it('[app:new-tab-shows-added-widgets] the page can ask to remove a widget and nothing else', async () => {
  const page = await newTab()
  const before = await app.evaluate(() => (globalThis as unknown as { __orivonDevIntegrations: { entries: () => Array<{ id: string }> } }).__orivonDevIntegrations.entries().map((entry) => entry.id))
  await page.evaluate(async (id) => {
    const bridge = (window as unknown as { orivonNewTab: { removeWidget: (id: string) => Promise<unknown>, shiftWidget: (id: string, by: number) => Promise<unknown> } }).orivonNewTab
    await bridge.removeWidget('builtin:newtab')
    await bridge.removeWidget(id.replace('#widget:weather', '#home'))
    await bridge.shiftWidget('builtin:newtab', 1)
  }, weatherId())
  const after = await app.evaluate(() => (globalThis as unknown as { __orivonDevIntegrations: { entries: () => Array<{ id: string }> } }).__orivonDevIntegrations.entries().map((entry) => entry.id))
  expect(after, 'no row went and none moved').toEqual(before)
  expect(await titles(page)).toEqual(['Weather', 'Clock'])
}, QA_TEST_TIMEOUT_MS)

it('[app:new-tab-shows-added-widgets] Remove takes the widget off the page, closes its view and deletes its row; the last one brings the words back', async () => {
  const page = await newTab()
  await pressMenu(page, clockId(), 'remove')
  await waitForCells(page, ['Weather'], 'the removed widget\'s cell is gone')
  expect(await widgetRows(), 'its row is gone from the registry').toEqual([weatherId()])
  expect(await waitFor(async () => JSON.stringify(await widgetPages()) === JSON.stringify([`${widgetSite.origin}/widgets/weather.html`]), 20_000), 'its view is closed').toBe(true)
  await viewsFollowCells(page, 'after Remove')
  expect(await page.evaluate(() => document.activeElement?.className ?? ''), 'the keyboard went to the widget that is left').toBe('widget-menu-button')

  await pressMenu(page, weatherId(), 'remove')
  await waitForCells(page, [], 'the last cell is gone')
  expect(await widgetRows()).toEqual([])
  expect(await waitFor(async () => (await widgetPages()).length === 0 && (await stackOf(app, tabAt, prefix())).widgets.length === 0, 20_000), 'no widget view is left').toBe(true)
  expect(await page.locator('#widgets-empty').textContent()).toBe(EMPTY_WORDS)
  expect(await page.locator('#widgets-empty').isVisible()).toBe(true)
  expect(await page.evaluate(() => document.activeElement?.id ?? ''), 'with no widget left the keyboard goes to the search box').toBe('search-input')
}, QA_TEST_TIMEOUT_MS)

it('[app:new-tab-shows-added-widgets] the views end when the tab leaves the new tab', async () => {
  const page = await newTab()
  expect(await addWidget(app, widgetSite.origin, WEATHER)).toBe(true)
  await waitForCells(page, ['Weather'], 'a widget is added again')
  await viewsFollowCells(page, 'before leaving')
  await visit(app, chrome, `${other.origin}/`)
  expect(await waitFor(async () => (await widgetPages()).length === 0 && (await stackOf(app, `${other.origin}/`, prefix())).widgets.length === 0, 20_000), 'the widget view ended with the new tab\'s page').toBe(true)
}, QA_TEST_TIMEOUT_MS)
