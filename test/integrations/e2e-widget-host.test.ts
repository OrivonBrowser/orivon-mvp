// Widgets, in the real shell: the pages of other Web3sites that the person added to the browser, shown inside a page that holds
// WIDGETS_0_1. A page is told of the widgets the person added and of nothing else; it places one at a rectangle of its own
// area, and the widget's page appears there as a view laid directly over that tab, kept inside the area the tab fills (the part
// outside is cut), moved when the page reports a new position (it scrolls), below every panel and popover the browser draws,
// only while its page is in front, and ended with `remove` or with the page. The widget's page cannot leave its own address or
// open a window. A widget row is added through the developer-only hook because a loopback site's manifest cannot be read; the
// question that adds a widget from a site's popover is e2e-widget-add.test.ts. Compositing cannot be seen under xvfb, so the
// spec reads the window's children in stacking order and their bounds. The site is the fixture of test/apps/integrations/widget-fixture/.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-widget-host.test.ts
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { runCommand } from '../support/auth-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS, visit } from '../support/qa-helpers.js'
import { answerQuestion, noNativeDialogs, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { delay, waitFor } from '../support/smoke-helpers.mjs'
import { askUseTracked, callCode, closeSiteInfo, openSiteInfo, readRows, registerBareSite, startAppServer } from './use-support.js'
import type { AppServer } from './use-support.js'
import { CLOCK, WEATHER, addWidget, addressesStarting, clipped, indexOfPart, inContents, stackOf, widgetSiteRoutes, within } from './widget-support.js'
import type { Box } from './widget-support.js'

const CODE = 'WIDGETS_0_1'
const NEXT = { type: 'text/html; charset=utf-8', body: '<!doctype html><title>next</title><body>next</body>' }

let app: ElectronApplication
let chrome: Page
let widgetSite: AppServer
let visitor: AppServer
let other: AppServer
let view: Page
/** The address of the tab the page that places widgets is in. */
let tabAt = ''
const servers: AppServer[] = []

const prefix = (): string => `${widgetSite.origin}/widgets/`
const weatherId = (): string => `${widgetSite.origin}#widget:weather`
const clockId = (): string => `${widgetSite.origin}#widget:clock`

beforeAll(async () => {
  const launched = await launchShell()
  app = launched.app
  chrome = launched.chrome
  await stubNativeDialogs(app)
  widgetSite = await startAppServer(widgetSiteRoutes())
  visitor = await startAppServer({ ...widgetSiteRoutes(), '/next': NEXT })
  other = await startAppServer()
  servers.push(widgetSite, visitor, other)
  await registerBareSite(app, widgetSite.origin, 'app.orivon.widgets.site')
  await registerBareSite(app, visitor.origin, 'app.orivon.widgets.visitor')
  await registerBareSite(app, other.origin, 'app.orivon.widgets.other')
  tabAt = `${visitor.origin}/`
  view = await visit(app, chrome, tabAt)
}, 120_000)

afterAll(async () => {
  await app.close().catch(() => {})
  await Promise.all(servers.map(async (server) => { await server.close() }))
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** The one placement the page holds, as `place` answered it. */
let handle = ''

/** The box of the one widget view over the tab, once it is there, and the area of the tab it must stay in. */
async function widgetOverTab (): Promise<{ widget: Box, tab: Box, widgetIndex: number, tabIndex: number } | undefined> {
  const stack = await stackOf(app, tabAt, prefix())
  const [index] = stack.widgets
  if (stack.tab === undefined || index === undefined || stack.widgets.length !== 1) return undefined
  return { widget: stack.views[index]!.bounds, tab: stack.tab, widgetIndex: index, tabIndex: stack.tabIndex }
}

/** Waits until the one widget view has `expected(tab)` as its bounds; `null` means the widget is no longer over the window. */
async function widgetSettlesAt (expected: (tab: Box) => Box | null): Promise<void> {
  let seen: Awaited<ReturnType<typeof widgetOverTab>>
  let tab: Box | undefined
  const matched = await waitFor(async () => {
    tab = (await stackOf(app, tabAt, prefix())).tab
    if (tab === undefined) return false
    const want = expected(tab)
    if (want === null) return (await stackOf(app, tabAt, prefix())).widgets.length === 0
    seen = await widgetOverTab()
    return seen !== undefined && JSON.stringify(seen.widget) === JSON.stringify(want)
  }, 15_000)
  expect(matched, `the widget settles at the expected box (tab ${JSON.stringify(tab)}, last seen ${JSON.stringify(seen)})`).toBe(true)
}

const at = (x: number, y: number, width: number, height: number): ((tab: Box) => Box | null) => (tab) => clipped(tab, { x, y, width, height })

async function widgetGone (): Promise<void> {
  const gone = await waitFor(async () => (await stackOf(app, tabAt, prefix())).widgets.length === 0, 15_000)
  expect(gone, 'no widget view is over the window').toBe(true)
}

/** Waits until the live pages whose address starts with the widget site's widgets folder are exactly `expected`: a view's page has an address once its load has begun, which is later than the view's place in the window. */
async function widgetPagesAre (expected: readonly string[], why: string): Promise<void> {
  let seen: string[] = []
  const matched = await waitFor(async () => {
    seen = (await addressesStarting(app, prefix())).sort()
    return JSON.stringify(seen) === JSON.stringify([...expected].sort())
  }, 20_000)
  expect(matched, `${why} (last seen ${JSON.stringify(seen)})`).toBe(true)
}

const move = async (x: number, y: number, width: number, height: number): Promise<unknown> => await callCode(visitor, view, CODE, 'move', [handle, x, y, width, height])

it('[app:widgets-0-1-lists-added-widgets] a page is asked once to see and to show widgets, and is told of exactly the widgets the person added', async () => {
  const asked = askUseTracked(visitor, view, [CODE])
  const panel = await waitQuestion(app)
  const rows = await readRows(panel)
  expect(rows.map((row) => row.words).sort()).toEqual(['See the widgets you added', 'Show the widgets you added inside this page'])
  await answerQuestion(app, 'Allow on this site')
  const outcome = await asked.outcome
  expect(outcome).toMatchObject({ handles: [{ code: CODE }] })
  expect('handles' in outcome ? outcome.handles[0]?.functions.slice().sort() : []).toEqual(['list', 'move', 'place', 'remove'])

  expect(await callCode(visitor, view, CODE, 'list', [])).toEqual({ value: [] })
  expect(await addWidget(app, widgetSite.origin, WEATHER)).toBe(true)
  expect(await addWidget(app, widgetSite.origin, CLOCK)).toBe(true)
  const listed = await callCode(visitor, view, CODE, 'list', []) as { value: Array<{ id: string }> }
  expect([...listed.value].sort((a, b) => a.id.localeCompare(b.id))).toEqual([
    { id: clockId(), name: 'Clock', origin: widgetSite.origin, minWidth: null, minHeight: null },
    { id: weatherId(), name: 'Weather', origin: widgetSite.origin, minWidth: 120, minHeight: 80 }
  ])
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('[app:widget-view-stays-inside-the-placing-page] a placed widget appears at the rectangle asked for, directly over its tab, and runs as its own site', async () => {
  const placed = await callCode(visitor, view, CODE, 'place', [weatherId(), 40, 60, 300, 200]) as { value?: { placement: string }, error?: string }
  expect(placed.error).toBeUndefined()
  handle = placed.value?.placement ?? ''
  expect(handle).not.toBe('')
  await widgetSettlesAt(at(40, 60, 300, 200))
  const there = await widgetOverTab()
  expect(there?.widgetIndex, 'the widget is the view directly over the tab').toBe((there?.tabIndex ?? -2) + 1)
  expect(await waitFor(async () => await inContents(app, prefix(), 'document.body.dataset.orivon') === 'object', 20_000), 'the widget page ran with the bridge any Web3site gets').toBe(true)
  await widgetPagesAre([`${widgetSite.origin}/widgets/weather.html`], 'the widget runs its own page')
}, QA_TEST_TIMEOUT_MS)

it('[app:widget-view-stays-inside-the-placing-page] the widget follows the page\'s reports and is cut at the edge of the area, never drawn over the browser\'s own controls', async () => {
  // Scrolled up past the top and out at the left: the part outside the area is cut.
  expect(await move(40, -30, 300, 200)).toEqual({ value: true })
  await widgetSettlesAt(at(40, -30, 300, 200))
  expect((await widgetOverTab())?.widget.height).toBe(170)
  expect(await move(-50, 60, 300, 200)).toEqual({ value: true })
  await widgetSettlesAt(at(-50, 60, 300, 200))
  expect((await widgetOverTab())?.widget.width).toBe(250)
  // Past the right and bottom edges, with what the widget needs (120 by 80) still in view.
  const area = (await widgetOverTab())?.tab as Box
  expect(await move(area.width - 150, area.height - 100, 300, 200)).toEqual({ value: true })
  await widgetSettlesAt(at(area.width - 150, area.height - 100, 300, 200))
  expect((await widgetOverTab())?.widget).toMatchObject({ width: 150, height: 100 })
  // Cut below what it declared it needs, wide or high, or to a sliver: no view over the window, and the placement lives on.
  expect(await move(area.width - 100, area.height - 100, 300, 200)).toEqual({ value: true })
  await widgetGone()
  expect(await move(area.width - 150, area.height - 60, 300, 200)).toEqual({ value: true })
  await widgetGone()
  expect(await move(area.width - 2, 40, 300, 200)).toEqual({ value: true })
  await widgetGone()
  await widgetPagesAre([`${widgetSite.origin}/widgets/weather.html`], 'the placement lives on while too little of it is in view')
  expect(await move(area.width - 150, area.height - 100, 300, 200)).toEqual({ value: true })
  await widgetSettlesAt(at(area.width - 150, area.height - 100, 300, 200))
  // Wholly outside: no view over the window, and the placement lives on to come back.
  expect(await move(0, area.height + 500, 300, 200)).toEqual({ value: true })
  await widgetGone()
  await widgetPagesAre([`${widgetSite.origin}/widgets/weather.html`], 'the placement lives on while no view is over the window')
  expect(await move(10, 20, 300, 200)).toEqual({ value: true })
  await widgetSettlesAt(at(10, 20, 300, 200))
  const back = await widgetOverTab()
  expect(back !== undefined && within(back.widget, back.tab)).toBe(true)
}, QA_TEST_TIMEOUT_MS)

it('[app:widget-view-stays-inside-the-placing-page] a smaller window cuts the widget to the area that is left', async () => {
  expect(await move(300, 200, 400, 300)).toEqual({ value: true })
  await widgetSettlesAt(at(300, 200, 400, 300))
  const before = (await widgetOverTab())?.tab as Box
  await app.evaluate(({ BaseWindow }) => {
    const [win] = BaseWindow.getAllWindows()
    if (win === undefined) return
    const bounds = win.getBounds()
    win.setBounds({ ...bounds, width: bounds.width - 400, height: bounds.height - 250 })
  })
  expect(await waitFor(async () => (await stackOf(app, tabAt, prefix())).tab?.width !== before.width, 15_000), 'the tab area changed with the window').toBe(true)
  await widgetSettlesAt(at(300, 200, 400, 300))
  const after = await widgetOverTab()
  expect(after !== undefined && within(after.widget, after.tab)).toBe(true)
  expect(await move(40, 60, 300, 200)).toEqual({ value: true })
  await widgetSettlesAt(at(40, 60, 300, 200))
}, QA_TEST_TIMEOUT_MS)

it('[app:widget-view-stays-inside-the-placing-page] the question panel and a popover are stacked above the widget, and the widget stays in the window', async () => {
  const asked = askUseTracked(visitor, view, ['BTC_NET_0_1'])
  await waitQuestion(app)
  const withPanel = await stackOf(app, tabAt, prefix())
  const panel = indexOfPart(withPanel.views, 'overlay=question')
  expect(panel, 'the question panel is a view of the window').toBeGreaterThan(-1)
  expect(withPanel.widgets).toHaveLength(1)
  const widgetIndex = withPanel.widgets[0] as number
  expect(widgetIndex).toBe(withPanel.tabIndex + 1)
  expect(panel, 'the panel is above the widget').toBeGreaterThan(widgetIndex)
  expect(withPanel.views[widgetIndex]?.visible).toBe(true)
  await answerQuestion(app, 'Not now')
  expect(await asked.outcome).toEqual({ error: 'denied' })

  const popup = await openSiteInfo(app, chrome)
  const withPopup = await stackOf(app, tabAt, prefix())
  const popover = indexOfPart(withPopup.views, '/site-info/')
  expect(popover, 'the site info popover is a view of the window').toBeGreaterThan(-1)
  expect(popover, 'the popover is above the widget').toBeGreaterThan(withPopup.widgets[0] as number)
  await closeSiteInfo(app, popup)
  await widgetSettlesAt(at(40, 60, 300, 200))
}, QA_TEST_TIMEOUT_MS)

it('[app:widget-page-is-locked-to-its-address] a widget\'s page cannot go to another page of its site, another site, or open a window', async () => {
  const own = `${widgetSite.origin}/widgets/weather.html`
  await inContents(app, prefix(), `(() => { location.href = '${widgetSite.origin}/widgets/elsewhere.html'; return 'ran' })()`)
  await delay(1_500)
  expect(await addressesStarting(app, widgetSite.origin), 'it stays on its own page').toEqual([own])
  await inContents(app, prefix(), `(() => { location.href = '${visitor.origin}/next'; return 'ran' })()`)
  await delay(1_500)
  expect(await addressesStarting(app, prefix()), 'it stays on its own page').toEqual([own])
  expect(await addressesStarting(app, `${visitor.origin}/next`), 'nothing loaded the other site').toEqual([])
  await inContents(app, prefix(), `(() => { window.open('${widgetSite.origin}/widgets/elsewhere.html'); window.open('${visitor.origin}/next'); return 'ran' })()`)
  await delay(1_500)
  expect(await addressesStarting(app, widgetSite.origin), 'no window was opened').toEqual([own])
  expect(await addressesStarting(app, `${visitor.origin}/next`), 'no window was opened').toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('[app:widget-view-stays-inside-the-placing-page] a placement belongs to its page: another page cannot move or remove it, and it shows only while its own page is in front', async () => {
  await runCommand(chrome, 'tab.new')
  const second = await visit(app, chrome, `${other.origin}/`)
  await widgetGone()
  const asked = askUseTracked(other, second, [CODE])
  await waitQuestion(app)
  await answerQuestion(app, 'Allow on this site')
  expect(await asked.outcome).toMatchObject({ handles: [{ code: CODE }] })
  expect(await callCode(other, second, CODE, 'move', [handle, 0, 0, 100, 100])).toEqual({ value: false })
  expect(await callCode(other, second, CODE, 'remove', [handle])).toEqual({ value: false })
  await widgetPagesAre([`${widgetSite.origin}/widgets/weather.html`], 'the first page\'s widget is still alive')
  await runCommand(chrome, 'tab.previous')
  await widgetSettlesAt(at(40, 60, 300, 200))
}, QA_TEST_TIMEOUT_MS)

it('[app:widget-page-asks-nothing-over-another-tab] a question the widget\'s page asks is refused, never drawn over the tab in front', async () => {
  await runCommand(chrome, 'tab.next')
  expect(await waitFor(async () => (await addressesStarting(app, `${other.origin}/`)).length > 0 && (await stackOf(app, `${other.origin}/`, prefix())).widgets.length === 0, 15_000), 'the other tab is in front and the widget is not over it').toBe(true)
  expect(await inContents(app, prefix(), 'window.askForGrant()'), 'the widget\'s own question is refused as closed').toBe('closed')
  const views = (await stackOf(app, `${other.origin}/`, prefix())).views
  expect(indexOfPart(views, 'overlay=question'), 'no question panel is drawn over the tab in front').toBe(-1)
  await runCommand(chrome, 'tab.previous')
  await widgetSettlesAt(at(40, 60, 300, 200))
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('[app:widget-view-stays-inside-the-placing-page] remove closes the widget, a second remove finds nothing, and a request the widget cannot be shown for is refused, at most eight at once', async () => {
  expect(await callCode(visitor, view, CODE, 'remove', [handle])).toEqual({ value: true })
  await widgetGone()
  expect(await waitFor(async () => (await addressesStarting(app, prefix())).length === 0, 15_000), 'the widget\'s page is closed').toBe(true)
  expect(await callCode(visitor, view, CODE, 'remove', [handle])).toEqual({ value: false })
  expect(await callCode(visitor, view, CODE, 'place', [weatherId(), 0, 0, 50, 50])).toEqual({ error: 'invalid' })
  expect(await callCode(visitor, view, CODE, 'place', [`${widgetSite.origin}#widget:nothing`, 0, 0, 200, 200])).toEqual({ error: 'invalid' })
  expect(await callCode(visitor, view, CODE, 'place', [clockId(), 0, 0, 0, 200])).toEqual({ error: 'invalid' })
  let refusedAt = 0
  for (let each = 0; each < 9 && refusedAt === 0; each += 1) {
    const result = await callCode(visitor, view, CODE, 'place', [clockId(), 10 * each, 10 * each, 120, 80])
    if ('error' in result) refusedAt = each + 1
  }
  expect(refusedAt, 'the ninth widget of one page is refused').toBe(9)
  await widgetPagesAre(Array.from({ length: 8 }, () => `${widgetSite.origin}/widgets/clock.html`), 'eight widgets are alive')
}, QA_TEST_TIMEOUT_MS)

it('[app:widget-view-stays-inside-the-placing-page] a widget follows the page as it scrolls: moved where the page reports its element, cut at the top, gone past it and back again', async () => {
  // The tab goes to the long page, which ends every placement the last page made.
  tabAt = `${visitor.origin}/long.html`
  view = await visit(app, chrome, tabAt)
  expect(await waitFor(async () => await view.evaluate(() => document.body.dataset['ready'] === '1' || document.body.dataset['failed'] !== undefined), 30_000), 'the page placed its widget').toBe(true)
  expect(await view.evaluate(() => document.body.dataset['failed'] ?? null), 'the page placed its widget without an error').toBeNull()
  // At the top of the page the widget sits 74 pixels into the area, less of its height than the 80 it needs: no view over the window, and the placement lives on.
  await widgetGone()
  await widgetPagesAre([`${widgetSite.origin}/widgets/weather.html`], 'only the page\'s own widget is left')

  const scrollTo = async (top: number): Promise<void> => { await view.evaluate((y) => { window.scrollTo(0, y) }, top) }
  await scrollTo(250)
  await widgetSettlesAt(at(40, 150, 300, 200))
  await scrollTo(500)
  await widgetSettlesAt(at(40, -100, 300, 200))
  expect((await widgetOverTab())?.widget.height, 'half of it is cut at the top').toBe(100)
  await scrollTo(800)
  await widgetGone()
  await scrollTo(250)
  await widgetSettlesAt(at(40, 150, 300, 200))
  await scrollTo(0)
  await widgetGone()
}, QA_TEST_TIMEOUT_MS)

it('[app:widget-view-stays-inside-the-placing-page] the placements end when the tab goes to another page', async () => {
  tabAt = `${visitor.origin}/next`
  await visit(app, chrome, tabAt)
  await widgetGone()
  expect(await waitFor(async () => (await addressesStarting(app, prefix())).length === 0, 20_000), 'every widget page is closed').toBe(true)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)
