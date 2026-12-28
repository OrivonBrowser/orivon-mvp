// The Account's panel inside the confirmation sheet, in the running shell. The first things proved are the ones nothing else measured: the
// panel's view lies over the sheet's, a click in it never reaches the sheet's page, a key typed in it never moves the sheet's focus to
// Confirm, the keyboard stays with the sheet until the panel is clicked, and the panel follows the sheet when the window is resized.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-confirm-sheet-panel.test.ts
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { askConfirm, confirmResults, pressDisplayKey, waitConfirm } from '../support/confirm-support.js'
import { focusWebContents, underVirtualDisplay } from '../support/focus-helpers.js'
import { pressPointer } from '../support/native-pointer.js'
import { assertNoElectronSurvivors, mainOutput } from '../support/launch-electron.mjs'
import { QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { delay, waitFor } from '../support/smoke-helpers.mjs'
import { PANEL_SPEC, PANEL_URL, launchPanelSite, sheetLayout, waitForPageAt, windowViews } from './panel-support.js'
import type { Place } from './panel-support.js'

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

interface PanelFacts {
  readonly clicks: Record<string, number>
  readonly keys: number
  readonly focused: number
  readonly heard: boolean
  readonly local: string | null
  readonly hasBridge: boolean
}

const panelFacts = async (panel: Page): Promise<PanelFacts> => await panel.evaluate(() => (window as unknown as { __panelState: () => PanelFacts }).__panelState())

/** Opens the sheet over the front tab and waits for the panel to be laid over its body. */
async function openPanelSheet (app: ElectronApplication): Promise<{ sheet: Page, panel: Page, n: number }> {
  const n = await askConfirm(app, PANEL_SPEC)
  const sheet = await waitConfirm(app, false)
  expect(await waitFor(async () => (await windowViews(app)).panel?.visible === true, 30_000)).toBe(true)
  const panel = await waitForPageAt(app, PANEL_URL)
  await panel.waitForLoadState('load')
  return { sheet, panel, n }
}

/** A point of `place` (a view's rectangle in the window's content) in the screen's pixels. */
const onScreen = async (app: ElectronApplication, view: Place, local: { x: number, y: number }): Promise<{ x: number, y: number }> => {
  const content = (await windowViews(app)).content
  return { x: Math.round(content.x + view.x + local.x), y: Math.round(content.y + view.y + local.y) }
}

/** The middle of a control of the panel, in screen pixels, scrolled into the panel's box first and checked to be inside it. */
async function insidePanel (app: ElectronApplication, panel: Page, selector: string, place: Place): Promise<{ x: number, y: number }> {
  await panel.locator(selector).scrollIntoViewIfNeeded()
  const box = (await panel.locator(selector).boundingBox()) as { x: number, y: number, width: number, height: number }
  const middle = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  expect(middle.y).toBeGreaterThan(0)
  expect(middle.y).toBeLessThan(place.height)
  return await onScreen(app, place, middle)
}

/** The sheet that carries a panel is as tall as the window leaves it: 600 at the least, 820 at the most, and the host keeps a margin to the area's edges. */
const SHEET_LEAST = 600
const SHEET_MOST = 820
const MARGIN = 8

interface Settled { readonly frame: Place, readonly place: Place, readonly layout: Awaited<ReturnType<typeof sheetLayout>> }

/**
 * Waits for the window to be `content` tall with the sheet at the height that leaves (`height`, or the whole area less the margin when none is given),
 * the page laid out to it and the panel inside the box the page reports for it (the panel follows the page's report, which comes after the layout), and reads both.
 */
async function settledIn (app: ElectronApplication, sheet: Page, content: number, height?: number): Promise<Settled> {
  const read = async (): Promise<Settled | null> => {
    const views = await windowViews(app)
    if (views.sheet === null || views.panel?.visible !== true || views.contentSize.height !== content) return null
    const expected = height ?? views.contentSize.height - MARGIN - views.sheet.y
    const layout = await sheetLayout(sheet)
    if (views.sheet.height !== expected || layout.root.height !== expected) return null
    const inside = views.panel.y >= views.sheet.y + layout.slot.y && views.panel.y + views.panel.height <= views.sheet.y + layout.slot.y + layout.slot.height
    return inside ? { frame: views.sheet, place: views.panel, layout } : null
  }
  const found: { value: Settled | null } = { value: null }
  expect(await waitFor(async () => { found.value = await read(); return found.value !== null }, 30_000)).toBe(true)
  return found.value as Settled
}

it('lays the panel over the sheet\'s body, between the facts and the buttons, and follows the sheet when the window is resized', async () => {
  const run = await launchPanelSite()
  try {
    const { sheet } = await openPanelSheet(run.app)

    const views = await windowViews(run.app)
    const frame = views.sheet as Place
    const place = views.panel as Place
    // The panel is a later child of the window than the sheet, so it is drawn over it.
    expect(views.panelIndex).toBeGreaterThan(views.sheetIndex)
    // Main's arithmetic against what the page really laid out: below the asker and the facts, above the buttons, inside the sides.
    const layout = await sheetLayout(sheet)
    expect(place.y).toBeGreaterThanOrEqual(frame.y + layout.top.y + layout.top.height)
    expect(place.y + place.height).toBeLessThanOrEqual(frame.y + layout.foot.y)
    expect(place.x).toBeGreaterThanOrEqual(frame.x + layout.slot.x)
    expect(place.x + place.width).toBeLessThanOrEqual(frame.x + layout.slot.x + layout.slot.width)
    expect(place.height).toBeGreaterThan(100)
    // The sheet is as tall as the window leaves it, between the least and the most: when it is not at the most it fills the area to the host's margin.
    expect(frame.height).toBeGreaterThanOrEqual(SHEET_LEAST)
    expect(frame.height).toBeLessThanOrEqual(SHEET_MOST)
    if (frame.height < SHEET_MOST) expect(frame.y + frame.height + MARGIN).toBe(views.contentSize.height)
    expect(layout.root.height).toBe(frame.height)

    // Resized, the sheet is centred again and the panel keeps its place in it.
    const offset = { x: place.x - frame.x, y: place.y - frame.y }
    await run.app.evaluate(({ BaseWindow }) => { BaseWindow.getAllWindows()[0]?.setContentSize(1100, 780) })
    expect(await waitFor(async () => { const after = await windowViews(run.app); return after.sheet !== null && after.panel !== null && after.sheet.x !== frame.x })).toBe(true)
    const after = await windowViews(run.app)
    const frameAfter = after.sheet as Place
    const placeAfter = after.panel as Place
    expect(placeAfter.y - frameAfter.y).toBe(offset.y)
    expect(placeAfter.x).toBeGreaterThanOrEqual(frameAfter.x + 18)
    expect(placeAfter.x + placeAfter.width).toBeLessThanOrEqual(frameAfter.x + frameAfter.width - 18)
    expect(after.panelIndex).toBeGreaterThan(after.sheetIndex)
    expect(mainOutput(run.app)).not.toContain('uncaught exception')
  } finally {
    await run.close()
  }
}, QA_TEST_TIMEOUT_MS)

it('grows the sheet to 820 when the window has the room, gives every pixel above 600 to the panel, and follows the window as it is resized', async () => {
  const run = await launchPanelSite()
  try {
    const { sheet } = await openPanelSheet(run.app)
    const resize = async (height: number): Promise<void> => { await run.app.evaluate(({ BaseWindow }, size) => { BaseWindow.getAllWindows()[0]?.setContentSize(1280, size) }, height) }

    // A window of 780 leaves the sheet the whole area less the margin, which is more than the least and less than the most.
    await resize(780)
    const mid = await settledIn(run.app, sheet, 780)
    expect(mid.frame.height).toBeGreaterThan(SHEET_LEAST)
    expect(mid.frame.height).toBeLessThan(SHEET_MOST)

    await resize(1200)
    const tall = await settledIn(run.app, sheet, 1200, SHEET_MOST)
    // The band of the asker and the facts keeps its height, and the panel takes everything the sheet gained.
    expect(tall.layout.top.height).toBe(mid.layout.top.height)
    expect(tall.layout.foot.height).toBe(mid.layout.foot.height)
    expect(tall.layout.slot.height - mid.layout.slot.height).toBe(SHEET_MOST - mid.frame.height)
    expect(tall.place.y - tall.frame.y).toBe(mid.place.y - mid.frame.y)
    expect(tall.place.height - mid.place.height).toBe(SHEET_MOST - mid.frame.height)
    expect(tall.place.y + tall.place.height).toBeLessThanOrEqual(tall.frame.y + tall.layout.foot.y)
    // Reject and Confirm are in view, at the foot of the taller sheet.
    expect(tall.layout.confirm.y + tall.layout.confirm.height).toBeLessThanOrEqual(tall.frame.height)

    // Smaller again: the sheet and the panel follow, and the panel never lies over the buttons.
    await resize(780)
    const back = await settledIn(run.app, sheet, 780)
    expect(back.frame.height).toBe(mid.frame.height)
    expect(back.place.y + back.place.height).toBeLessThanOrEqual(back.frame.y + back.layout.foot.y)
    expect(back.place.height).toBe(mid.place.height)
    expect(mainOutput(run.app)).not.toContain('uncaught exception')
  } finally {
    await run.close()
  }
}, QA_TEST_TIMEOUT_MS)

it.skipIf(!underVirtualDisplay())('keeps the keyboard with the sheet until the panel is clicked, keeps every Tab typed in the panel inside it, and gives the keyboard back on Escape', async () => {
  const run = await launchPanelSite()
  try {
    const { sheet, panel } = await openPanelSheet(run.app)
    await sheet.evaluate(() => {
      const seen = { confirmFocus: 0, keys: 0, mouse: 0 }
      ;(window as unknown as { __sheetSeen: typeof seen }).__sheetSeen = seen
      document.addEventListener('focusin', (event) => { if ((event.target as HTMLElement).classList.contains('cs-confirm')) seen.confirmFocus += 1 })
      document.addEventListener('keydown', () => { seen.keys += 1 }, true)
      document.addEventListener('mousedown', () => { seen.mouse += 1 }, true)
    })
    const sheetSeen = async (): Promise<{ confirmFocus: number, keys: number, mouse: number }> => await sheet.evaluate(() => ({ ...(window as unknown as { __sheetSeen: { confirmFocus: number, keys: number, mouse: number } }).__sheetSeen }))
    const arming = async (): Promise<boolean> => await sheet.evaluate(() => document.querySelector('.cs')?.classList.contains('arming') === true)
    const views = await windowViews(run.app)
    const frame = views.sheet as Place
    const place = views.panel as Place
    const header = await onScreen(run.app, frame, { x: 120, y: 30 })

    // The panel asked for the keyboard at load (window.focus, field.focus); the sheet still has it.
    await delay(1_000)
    pressDisplayKey(header.x, header.y, 'a')
    expect(await waitFor(async () => (await sheetSeen()).keys >= 1)).toBe(true)
    expect((await panelFacts(panel)).keys).toBe(0)

    // A click in the panel is the panel's own, and the sheet's page hears nothing of it.
    const inField = await insidePanel(run.app, panel, '#field', place)
    const mouseBefore = (await sheetSeen()).mouse
    pressPointer(inField.x, inField.y, 1)
    expect(await waitFor(async () => (await panelFacts(panel)).focused >= 1)).toBe(true)
    await delay(300)
    expect((await sheetSeen()).mouse).toBe(mouseBefore)
    expect(await waitFor(async () => !(await arming()), 20_000)).toBe(true)

    // A key typed in the panel is the panel's, and it starts the sheet's guard over.
    const sheetKeys = (await sheetSeen()).keys
    pressDisplayKey(inField.x, inField.y, 'a')
    expect(await waitFor(async () => (await panelFacts(panel)).keys >= 1)).toBe(true)
    expect(await waitFor(arming, 5_000)).toBe(true)

    // Tab, and more Tabs than the panel has controls: focus goes round the panel's own controls and the sheet's Confirm never takes it.
    const stops: string[] = []
    for (let press = 0; press < 10; press += 1) {
      const before = await panel.evaluate(() => document.activeElement?.id ?? '')
      pressDisplayKey(inField.x, inField.y, 'Tab')
      expect(await waitFor(async () => (await panel.evaluate(() => document.activeElement?.id ?? '')) !== before, 5_000)).toBe(true)
      stops.push(await panel.evaluate(() => document.activeElement?.id ?? ''))
    }
    expect(stops.slice(0, 4)).toEqual(['fake-confirm', 'reject', 'continue', 'field'])
    expect(stops.every((id) => ['field', 'fake-confirm', 'reject', 'continue'].includes(id))).toBe(true)
    expect((await sheetSeen()).confirmFocus).toBe(0)
    expect(await sheet.evaluate(() => document.activeElement?.classList.contains('cs-confirm') === true)).toBe(false)
    expect((await sheetSeen()).keys).toBe(sheetKeys)
    expect(await confirmResults(run.app)).toEqual([])

    // Escape is the way out: the keyboard goes back to the sheet's frame, and a key typed now is the sheet's and not the panel's.
    pressDisplayKey(inField.x, inField.y, 'Escape')
    await delay(500)
    expect((await sheetSeen()).keys).toBe(sheetKeys)
    const panelKeys = (await panelFacts(panel)).keys
    pressDisplayKey(inField.x, inField.y, 'a')
    expect(await waitFor(async () => (await sheetSeen()).keys > sheetKeys)).toBe(true)
    expect((await panelFacts(panel)).keys).toBe(panelKeys)
    expect(await confirmResults(run.app)).toEqual([])
  } finally {
    await run.close()
  }
}, QA_TEST_TIMEOUT_MS)

it.skipIf(!underVirtualDisplay())('keeps a Tab typed in the sheet among the sheet\'s own buttons: it never reaches the panel before the panel is clicked', async () => {
  const run = await launchPanelSite()
  try {
    const { sheet, panel } = await openPanelSheet(run.app)
    await delay(1_000)
    const before = await panelFacts(panel)
    const views = await windowViews(run.app)
    const header = await onScreen(run.app, views.sheet as Place, { x: 120, y: 30 })
    const stops: string[] = []
    for (let press = 0; press < 6; press += 1) {
      pressDisplayKey(header.x, header.y, 'Tab')
      await delay(300)
      stops.push(await sheet.evaluate(() => document.activeElement?.className.split(' ').find((name) => name.startsWith('cs-')) ?? ''))
    }
    expect(stops.every((name) => name === 'cs-reject' || name === 'cs-confirm')).toBe(true)
    const after = await panelFacts(panel)
    expect(after.keys).toBe(before.keys)
    expect(after.focused).toBe(before.focused)
    expect(await confirmResults(run.app)).toEqual([])
  } finally {
    await run.close()
  }
}, QA_TEST_TIMEOUT_MS)

it.skipIf(!underVirtualDisplay())('lets a click in the panel reach the panel only: its fake Confirm answers nothing', async () => {
  const run = await launchPanelSite()
  try {
    const { sheet, panel } = await openPanelSheet(run.app)
    await focusWebContents(run.app, sheet.url())
    const views = await windowViews(run.app)
    const place = views.panel as Place
    const at = await insidePanel(run.app, panel, '#fake-confirm', place)
    await sheet.evaluate(() => { (window as unknown as { __mouse: number }).__mouse = 0; document.addEventListener('mousedown', () => { (window as unknown as { __mouse: number }).__mouse += 1 }, true) })
    pressPointer(at.x, at.y, 1)
    expect(await waitFor(async () => ((await panelFacts(panel)).clicks['fake-confirm'] ?? 0) >= 1)).toBe(true)
    await delay(500)
    expect(await sheet.evaluate(() => (window as unknown as { __mouse: number }).__mouse)).toBe(0)
    expect(await confirmResults(run.app)).toEqual([])
    expect(await waitFor(async () => (await windowViews(run.app)).sheet !== null, 1_000)).toBe(true)
  } finally {
    await run.close()
  }
}, QA_TEST_TIMEOUT_MS)
