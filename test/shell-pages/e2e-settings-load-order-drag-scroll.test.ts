// Integrations > Loading in a window too short for the whole ladder: a step dragged to the bottom or the top edge of the window scrolls
// the page by itself, and goes on scrolling while the pointer rests there, so a person can drop a step in a place the window does not
// show. Pointer and page are real; nothing here moves the page but the drag.
// RUN THIS WITH:
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/shell-pages/e2e-settings-load-order-drag-scroll.test.ts
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors, closeElectron, mainOutput } from '../support/launch-electron.mjs'
import { REAL_IPFS_NODE } from '../support/launch-env.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { prepareWindow } from '../support/qa-visual.js'
import { openIntegrations } from '../support/integrations-page-support.js'
import { ETHFS_ROW, FRESH_LOAD_ORDER, FRESH_ROW_IDS, LOAD_ROWS, loadRow, savedLoadOrder, WEB3_ROW } from '../support/load-order-support.js'
import { ABSENCE_SETTLE_MS, waitFor } from '../support/smoke-helpers.mjs'
import { encodeLoadOrder } from '../../src/protocols/resolution/load-order.js'
import { GATEWAYS_ROW_ID as IPFS_GATEWAYS, NODE_ROW_ID as IPFS_NODE } from '../../src/packages/ipfs/integration/tests/ipfs-rows.test-helpers.js'
import { SWARM_ROW } from '../support/load-order-support.js'

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

/** Short enough that the ladder, eight steps tall, runs on well below the window. */
const SHORT_WINDOW = { width: 1024, height: 700 }
/** How far from the window's edge the pointer rests: inside the band that scrolls, and over no step's controls. */
const REST = 6

async function openShortLadder (): Promise<{ app: ElectronApplication, page: Page }> {
  const { app, chrome } = await launchShell({ env: REAL_IPFS_NODE })
  await prepareWindow(app, SHORT_WINDOW)
  const page = await openIntegrations(app, chrome, '/loading')
  await page.waitForSelector(LOAD_ROWS)
  return { app, page }
}

/** Where the page that scrolls stands: how far down it is, how far it can go, and how tall the window it shows is. */
const reading = async (page: Page): Promise<{ scroll: number, furthest: number, window: number }> => await page.evaluate(() => {
  const content = document.querySelector('.content') as HTMLElement
  return { scroll: content.scrollTop, furthest: content.scrollHeight - content.clientHeight, window: window.innerHeight }
})

const placeOf = async (page: Page, id: string): Promise<{ top: number, bottom: number }> =>
  await loadRow(page, id).evaluate((row) => { const box = row.getBoundingClientRect(); return { top: box.top, bottom: box.bottom } })

const orderOf = async (page: Page): Promise<string[]> =>
  await page.locator(LOAD_ROWS).evaluateAll((rows) => rows.map((row) => (row as HTMLElement).dataset['id'] ?? ''))

/** Presses on the grip of `id`, moves past the drag threshold and on to `y` of the window, and returns before the release. Returns the x it holds. */
async function carryTo (page: Page, id: string, y: number): Promise<number> {
  const grip = await page.locator(`${LOAD_ROWS}[data-id="${id}"] .drag-grip`).boundingBox()
  if (grip === null) throw new Error(`the grip of ${id} is not drawn`)
  const x = grip.x + grip.width / 2
  const from = grip.y + grip.height / 2
  await page.mouse.move(x, from)
  await page.mouse.down()
  await page.mouse.move(x, from + (y > from ? 12 : -12), { steps: 3 })
  await page.mouse.move(x, y, { steps: 8 })
  return x
}

const savedAs = (ids: readonly string[]): string =>
  encodeLoadOrder(ids.map((id) => FRESH_LOAD_ORDER.find((row) => row.id === id) ?? { id, mode: 'on' as const }))

async function expectSaved (app: ElectronApplication, page: Page, ids: readonly string[]): Promise<void> {
  expect(await waitFor(async () => (await orderOf(page)).join() === ids.join())).toBe(true)
  expect(await waitFor(async () => (await savedLoadOrder(app)) === savedAs(ids))).toBe(true)
  expect(await page.locator('.load-order .drag-lifted, .load-order .drop-line').count()).toBe(0)
  expect(await page.evaluate(() => document.body.classList.contains('dragging'))).toBe(false)
}

it('scrolls down by itself while a step is held at the bottom edge, and drops it before a step that started below the window', async () => {
  const { app, page } = await openShortLadder()
  try {
    await page.evaluate(() => { document.querySelector('.load-order')?.scrollIntoView({ block: 'start' }) })
    const start = await reading(page)
    expect(start.furthest).toBeGreaterThan(0)
    // The step to drop before is out of the window, and the one carried is clear of the top band.
    expect((await placeOf(page, 'http')).top).toBeGreaterThanOrEqual(start.window)
    expect((await placeOf(page, 'owner')).top).toBeGreaterThan(40)

    const x = await carryTo(page, 'owner', start.window - REST)
    // Nothing moves the pointer from here: the page goes down by itself, to the end of what it can show.
    expect(await waitFor(async () => (await reading(page)).scroll > start.scroll)).toBe(true)
    expect(await waitFor(async () => { const now = await reading(page); return now.scroll >= now.furthest - 1 })).toBe(true)
    const target = await placeOf(page, 'http')
    expect(target.top).toBeLessThan(start.window)
    await page.mouse.move(x, target.top + 4, { steps: 6 })
    expect(await page.locator('.load-order .drop-line:not([hidden])').count()).toBe(1)
    await page.mouse.up()
    await expectSaved(app, page, [IPFS_NODE, SWARM_ROW, ETHFS_ROW, IPFS_GATEWAYS, WEB3_ROW, 'https', 'owner', 'http'])
    expect(await savedLoadOrder(app)).not.toBe(encodeLoadOrder(FRESH_LOAD_ORDER))
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

it('scrolls up by itself while a step is held at the top edge, and drops it before a step that started above the window', async () => {
  const { app, page } = await openShortLadder()
  try {
    await page.evaluate(() => { const content = document.querySelector('.content') as HTMLElement; content.scrollTop = content.scrollHeight })
    const start = await reading(page)
    expect(start.scroll).toBeGreaterThan(0)
    expect((await placeOf(page, 'owner')).bottom).toBeLessThanOrEqual(0)
    expect((await placeOf(page, 'http')).bottom).toBeLessThan(start.window - 40)

    const x = await carryTo(page, 'http', REST)
    // Nothing moves the pointer from here: the page goes up by itself until the first step has come well into the window.
    expect(await waitFor(async () => (await placeOf(page, 'owner')).top >= 150)).toBe(true)
    // The page goes on while the pointer is in the band: it leaves it, and then the step to drop before holds still.
    await page.mouse.move(x, start.window / 2, { steps: 3 })
    const target = await placeOf(page, 'owner')
    expect(target.top).toBeGreaterThan(40)
    expect(target.top).toBeLessThan(start.window - 40)
    await page.mouse.move(x, target.top + 4, { steps: 6 })
    expect(await page.locator('.load-order .drop-line:not([hidden])').count()).toBe(1)
    await page.mouse.up()
    await expectSaved(app, page, ['http', ...FRESH_ROW_IDS.filter((id) => id !== 'http')])
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

it('stops scrolling when the step is dropped, and when the pointer leaves the band', async () => {
  const { app, page } = await openShortLadder()
  try {
    await page.evaluate(() => { document.querySelector('.load-order')?.scrollIntoView({ block: 'start' }) })
    const start = await reading(page)
    const x = await carryTo(page, 'owner', start.window - REST)
    expect(await waitFor(async () => (await reading(page)).scroll > start.scroll + 40)).toBe(true)
    // Out of the band the page stays where it is, though the button is still down: an absence, so it is read once after it has had time to move.
    await page.mouse.move(x, start.window / 2, { steps: 4 })
    const left = (await reading(page)).scroll
    await new Promise((resolve) => { setTimeout(resolve, ABSENCE_SETTLE_MS) })
    expect((await reading(page)).scroll).toBe(left)
    // Escape leaves the order as it was.
    await page.keyboard.press('Escape')
    await page.mouse.up()
    expect(await waitFor(async () => await page.locator('.load-order .drag-lifted').count() === 0)).toBe(true)
    expect(await orderOf(page)).toEqual(FRESH_ROW_IDS)
    expect(await savedLoadOrder(app) ?? encodeLoadOrder(FRESH_LOAD_ORDER)).toBe(encodeLoadOrder(FRESH_LOAD_ORDER))
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)
