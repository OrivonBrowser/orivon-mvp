// Integrations > Loading (the ladder of loaders, "First that answers"), in the running shell: the rows in the default order with their
// modes, the loader that answers first and the PATH strip, a drag by the number that saves the new order to the settings file at once,
// the arrows, Alt+Up / Alt+Down on a number, Escape in the middle of a drag, a settings push that arrives during a drag, the second
// press an HTTP row asks for, the link that restores the order, the address the rest of the browser points people at, and Settings >
// Web3 showing the order as a line that leads here. The rows are the ones the build lists, read from its fresh order: the ladder moves and
// switches them the same whatever packages add rows to it; what a package says in the note of its own row is that package's spec.
// RUN THIS WITH:
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/shell-pages/e2e-settings-load-order.test.ts
import type { ElectronApplication, Locator, Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors, closeElectron, mainOutput } from '../support/launch-electron.mjs'
import { REAL_IPFS_NODE } from '../support/launch-env.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { prepareWindow } from '../support/qa-visual.js'
import { backLink, openIntegrations } from '../support/integrations-page-support.js'
import { dragBefore, FRESH_LOAD_ORDER, FRESH_ROW_IDS, loadRowMode, loadRowModes, savedLoadOrder, setLoadRowMode } from '../support/load-order-support.js'
import { openSettings } from '../support/web3sites-kept-support.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { LOAD_ORDER_PLACE, encodeLoadOrder } from '../../src/protocols/resolution/load-order.js'

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

const TABLE = '.load-order'
const ROWS = `${TABLE} .lo-row`

const savedOrder = savedLoadOrder

/** The rows between the person's own and the web servers are the ones packages add: the first answers first, the second is the one a row is dragged before, and the one that asks first is the one an arrow moves. */
const PACKAGE_ROWS = FRESH_LOAD_ORDER.filter((row) => !['owner', 'https', 'http'].includes(row.id))
const FIRST = (PACKAGE_ROWS[0] as typeof PACKAGE_ROWS[number]).id
const SECOND = (PACKAGE_ROWS[1] as typeof PACKAGE_ROWS[number]).id
const ASKING = (FRESH_LOAD_ORDER.find((row) => row.mode === 'ask') as typeof FRESH_LOAD_ORDER[number]).id
/** The places the count of a move counts: every row of the ladder and the two record types no source gathers yet. */
const PLACES = FRESH_ROW_IDS.length + 2

const modeOf = (rows: readonly typeof FRESH_LOAD_ORDER[number][], id: string): typeof FRESH_LOAD_ORDER[number] => rows.find((row) => row.id === id) as typeof FRESH_LOAD_ORDER[number]
/** `ids` with `id` taken out and put before `target`. */
const placedBefore = (ids: readonly string[], id: string, target: string): string[] => { const rest = ids.filter((each) => each !== id); rest.splice(rest.indexOf(target), 0, id); return rest }
/** `ids` with `id` one place higher. */
const movedUp = (ids: readonly string[], id: string): string[] => placedBefore(ids, id, ids[ids.indexOf(id) - 1] as string)
/** The name a row's source line gives it, as the table draws it. */
const nameOf = async (page: Page, id: string): Promise<string> => ((await page.locator(`${ROWS}[data-id="${id}"] .lo-source-name`).textContent()) ?? '').trim()

const idsOf = async (page: Page): Promise<string[]> => await page.locator(ROWS).evaluateAll((rows) => rows.map((row) => (row as HTMLElement).dataset['id'] ?? ''))

const modesOf = loadRowModes

async function openTable (): Promise<{ app: ElectronApplication, chrome: Page, page: Page }> {
  const { app, chrome } = await launchShell({ env: REAL_IPFS_NODE })
  // A drag from the HTTPS row to the Swarm row needs both on screen, and four steps of the ladder lie between them: the window is
  // 1280 by 800 (724 high below the chrome), as it opens on a display that size, not the 692 or 661 a 768 high display leaves.
  await prepareWindow(app)
  const page = await openIntegrations(app, chrome, '/loading')
  await page.waitForSelector(ROWS)
  // The pointer reaches only what is on screen: the whole table is brought up under the top of the page.
  await page.evaluate(() => { document.querySelector('.load-order')?.scrollIntoView({ block: 'start' }) })
  return { app, chrome, page }
}

/** Waits for the rows to stand in `expected`, then asserts them, so a failure prints the order the page has. */
async function expectOrder (page: Page, expected: readonly string[]): Promise<void> {
  await waitFor(async () => (await idsOf(page)).join() === expected.join())
  expect(await idsOf(page)).toEqual(expected)
}

it('lists the eight rows in the default order, each with its mode, the HTTP row marked Unprotected and off, and no restore link', async () => {
  const { app, page } = await openTable()
  try {
    expect(await idsOf(page)).toEqual(FRESH_ROW_IDS)
    expect(await modesOf(page)).toEqual(FRESH_LOAD_ORDER.map((row) => `${row.id}:${row.mode}`))
    // The owner's default turns on or off; every other row can also ask first.
    expect(await page.locator(`${ROWS}[data-id="owner"] .lo-switch`).count()).toBe(1)
    expect(await page.locator(`${ROWS}[data-id="owner"] .lo-ask`).count()).toBe(0)
    expect(await page.locator(`${ROWS}[data-id="https"] .lo-ask`).count()).toBe(1)
    // The first loader that is on answers first, and the count and the path say the same.
    expect(await page.locator(`${ROWS}.lead`).evaluateAll((rows) => rows.map((row) => (row as HTMLElement).dataset['id']))).toEqual([FIRST])
    const sources = FRESH_LOAD_ORDER.filter((row) => row.id !== 'owner')
    expect(await page.locator(`${TABLE} .lo-count`).textContent()).toBe(`${String(sources.filter((row) => row.mode !== 'off').length)} of ${String(sources.length)} on, in order`)
    expect(await page.locator('.loading-rule .path-strip').getAttribute('aria-label')).toBe(`Path of a request: You open a name, loaded by ${await nameOf(page, FIRST)}.`)
    expect(await page.locator(`${ROWS}[data-id="owner"] .lo-badge`).count()).toBe(0)
    expect(await page.locator(`${ROWS}[data-id="http"] .badge.danger`).textContent()).toBe('Unprotected')
    expect(await page.locator(`${ROWS}[data-id="http"]`).evaluate((row) => row.classList.contains('off'))).toBe(true)
    expect(await page.locator(`${TABLE} .lo-warning`).isVisible()).toBe(false)
    expect(await page.locator(`${TABLE} .lo-restore`).isVisible()).toBe(false)
    expect(await page.locator(`${ROWS}[data-id="owner"] .drag-grip`).getAttribute('aria-label')).toBe('Move Site Owner Default')
    expect(await page.locator(`${ROWS}[data-id="${ASKING}"] .drag-grip`).getAttribute('aria-label')).toBe(`Move ${await nameOf(page, ASKING)}`)
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

it('moves a row by a pointer drag of its grip and saves the new order at once, then offers to restore the recommended sequence', async () => {
  const { app, page } = await openTable()
  try {
    // A mode alone is not a change of order: the link stays hidden until a row has moved.
    await setLoadRowMode(page, FIRST, 'ask')
    expect(await waitFor(async () => (await savedOrder(app))?.includes(`${FIRST}:ask`) === true)).toBe(true)
    expect(await page.locator(`${TABLE} .lo-restore`).isVisible()).toBe(false)
    await dragBefore(page, 'https', SECOND)
    expect(await page.locator(`${ROWS}[data-id="https"]`).evaluate((row) => row.classList.contains('drag-lifted'))).toBe(true)
    expect(await page.locator(`${TABLE} .drop-line:not([hidden])`).count()).toBe(1)
    await page.mouse.up()
    const expected = placedBefore(FRESH_ROW_IDS, 'https', SECOND)
    await expectOrder(page, expected)
    const moved = FRESH_LOAD_ORDER.map((row) => row.id === FIRST ? { id: row.id, mode: 'ask' as const } : row)
    expect(await waitFor(async () => (await savedOrder(app)) === encodeLoadOrder(expected.map((id) => moved.find((row) => row.id === id) as typeof moved[number])))).toBe(true)
    expect(await page.locator(`${TABLE} .drag-lifted, ${TABLE} .drop-line`).count()).toBe(0)
    expect(await page.evaluate(() => document.body.classList.contains('dragging'))).toBe(false)
    expect(await page.locator(`${TABLE} .lo-restore`).isVisible()).toBe(true)

    await page.locator(`${TABLE} .lo-restore`).click()
    // The order a fresh profile has comes back for the built-in rows and the rows of the packages the build carries alike, and the mode the person gave a row stays.
    await expectOrder(page, FRESH_ROW_IDS)
    const restored = await idsOf(page)
    expect(await waitFor(async () => (await savedOrder(app)) === encodeLoadOrder(restored.map((id) => moved.find((row) => row.id === id) as typeof moved[number])))).toBe(true)
    expect(await modesOf(page)).toEqual(restored.map((id) => { const row = moved.find((each) => each.id === id) as typeof moved[number]; return `${row.id}:${row.mode}` }))
    expect(await page.locator(`${TABLE} .lo-restore`).isVisible()).toBe(false)
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

it('moves a row one place with its arrows, disables the arrow that has nowhere to go, and says where it went', async () => {
  const { app, page } = await openTable()
  try {
    const up = (id: string): Locator => page.locator(`${ROWS}[data-id="${id}"] .lo-move.up`)
    const down = (id: string): Locator => page.locator(`${ROWS}[data-id="${id}"] .lo-move.down`)
    expect(await up('owner').isDisabled()).toBe(true)
    expect(await up(FIRST).isDisabled()).toBe(false)
    expect(await down('https').isDisabled()).toBe(false)
    expect(await down('http').isDisabled()).toBe(true)
    await up(ASKING).click()
    const afterUp = movedUp(FRESH_ROW_IDS, ASKING)
    await expectOrder(page, afterUp)
    // The saved order says the same up to the web servers, which stay where they were.
    expect(await waitFor(async () => (await savedOrder(app))?.startsWith(encodeLoadOrder(afterUp.slice(0, -2).map((id) => modeOf(FRESH_LOAD_ORDER, id)))) === true)).toBe(true)
    // Two rows of the packages the build carries changed places, and no built-in row did: that leaves the recommended order all the same.
    expect(await waitFor(async () => await page.locator(`${TABLE} .lo-restore`).isVisible())).toBe(true)
    // The count is of every place in the list: the eight sources and the two record types no source gathers yet.
    expect(await waitFor(async () => (await page.locator(`${TABLE} > [role="status"]`).textContent()) === `${await nameOf(page, ASKING)} moved to ${String(afterUp.indexOf(ASKING) + 1)} of ${String(PLACES)}`)).toBe(true)
    // The arrow that was pressed keeps the keyboard, though the row moved.
    expect(await page.evaluate(() => (document.activeElement as HTMLElement | null)?.getAttribute('aria-label'))).toBe(`Move ${await nameOf(page, ASKING)} up`)
    await down(ASKING).click()
    await expectOrder(page, FRESH_ROW_IDS)
    expect(await waitFor(async () => !(await page.locator(`${TABLE} .lo-restore`).isVisible()))).toBe(true)
    // An arrow with nowhere to go is switched off: a step that reaches the top hands the keyboard to the arrow beside it.
    await up(FIRST).click()
    await expectOrder(page, [FIRST, 'owner', ...FRESH_ROW_IDS.slice(2)])
    expect(await up(FIRST).isDisabled()).toBe(true)
    expect(await waitFor(async () => await page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? '') === await down(FIRST).getAttribute('aria-label'))).toBe(true)
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

it('moves a row one place on Alt+Up and Alt+Down, keeps the keyboard on its number and says where it went', async () => {
  const { app, page } = await openTable()
  try {
    const grip = page.locator(`${ROWS}[data-id="${ASKING}"] .drag-grip`)
    const asking = await nameOf(page, ASKING)
    await grip.focus()
    await page.keyboard.press('Alt+ArrowUp')
    const afterUp = movedUp(FRESH_ROW_IDS, ASKING)
    await expectOrder(page, afterUp)
    expect(await waitFor(async () => (await savedOrder(app))?.startsWith(encodeLoadOrder(afterUp.slice(0, -2).map((id) => modeOf(FRESH_LOAD_ORDER, id)))) === true)).toBe(true)
    expect(await page.evaluate(() => (document.activeElement as HTMLElement | null)?.getAttribute('aria-label'))).toBe(`Move ${asking}`)
    // The count is of every place in the list: the eight sources and the two record types no source gathers yet.
    expect(await page.locator(`${TABLE} > [role="status"]`).textContent()).toBe(`${asking} moved to ${String(afterUp.indexOf(ASKING) + 1)} of ${String(PLACES)}`)

    await page.keyboard.press('Alt+ArrowDown')
    await expectOrder(page, FRESH_ROW_IDS)
    expect(await page.evaluate(() => (document.activeElement as HTMLElement | null)?.getAttribute('aria-label'))).toBe(`Move ${asking}`)

    // At the top there is nowhere further to go: it says so and the order stays.
    const first = page.locator(`${ROWS}[data-id="owner"] .drag-grip`)
    await first.focus()
    await page.keyboard.press('Alt+ArrowUp')
    expect(await waitFor(async () => (await page.locator(`${TABLE} > [role="status"]`).textContent()) === 'Site Owner Default is already first')).toBe(true)
    expect(await idsOf(page)).toEqual(FRESH_ROW_IDS)
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

it('leaves the order alone when Escape ends a drag', async () => {
  const { app, page } = await openTable()
  try {
    await dragBefore(page, 'https', SECOND)
    expect(await page.evaluate(() => document.body.classList.contains('dragging'))).toBe(true)
    await page.keyboard.press('Escape')
    await page.mouse.up()
    expect(await waitFor(async () => await page.locator(`${TABLE} .drag-lifted`).count() === 0)).toBe(true)
    expect(await page.evaluate(() => document.body.classList.contains('dragging'))).toBe(false)
    expect(await idsOf(page)).toEqual(FRESH_ROW_IDS)
    expect(await savedOrder(app) ?? encodeLoadOrder(FRESH_LOAD_ORDER)).toBe(encodeLoadOrder(FRESH_LOAD_ORDER))
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

it('keeps a drag going when a push of the registry arrives, and draws the push once the drag has ended', async () => {
  const { app, page } = await openTable()
  try {
    const note = async (): Promise<string> => (await page.locator(`${ROWS}[data-id="${SECOND}"] .lo-note-text`).textContent()) ?? ''
    const noted = await note()
    expect(noted).not.toBe('')
    expect(await loadRowMode(page, SECOND)).toBe('on')
    await dragBefore(page, 'https', SECOND)
    // Another window switches the row Off, the choice the switch of its network makes: the push must not rebuild the list under the pointer. A declared row's id ends in `@` and the record type it is the row of, which is the key of its state.
    expect(await page.evaluate(async ([id, key]) => await (window as unknown as { orivonInternal: { request: (d: string, c: unknown) => Promise<unknown> } }).orivonInternal.request('integrations', { type: 'setState', id, key, state: 'off' }), [SECOND, SECOND.split('@')[1]])).toEqual({ ok: true })
    // Long enough for the push the change makes to reach the page, which holds it while a row is lifted.
    await page.waitForTimeout(300)
    expect(await loadRowMode(page, SECOND), 'the list is drawn as it was while the pointer holds a row').toBe('on')
    expect(await note()).toBe(noted)
    expect(await page.locator(`${ROWS}[data-id="https"]`).evaluate((row) => row.classList.contains('drag-lifted'))).toBe(true)
    await page.mouse.up()
    const expected = placedBefore(FRESH_ROW_IDS, 'https', SECOND)
    await expectOrder(page, expected)
    expect(await waitFor(async () => await loadRowMode(page, SECOND) === 'off')).toBe(true)
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

it('changes a row\'s mode at once, and asks for a second press before the HTTP row loads anything', async () => {
  const { app, page } = await openTable()
  try {
    await setLoadRowMode(page, FIRST, 'ask')
    expect(await waitFor(async () => (await savedOrder(app))?.includes(`${FIRST}:ask`) === true)).toBe(true)
    expect(await waitFor(async () => (await modesOf(page)).includes(`${FIRST}:ask`))).toBe(true)
    // Ask first is a toggle: pressed again, the row is On.
    await page.locator(`${ROWS}[data-id="${FIRST}"] .lo-ask`).click()
    expect(await waitFor(async () => (await savedOrder(app))?.includes(`${FIRST}:on`) === true)).toBe(true)

    const http = page.locator(`${ROWS}[data-id="http"] .lo-switch`)
    await http.click()
    expect(await page.locator(`${ROWS}[data-id="http"] .lo-switch.armed`).count()).toBe(1)
    await page.keyboard.press('Escape')
    expect(await page.locator(`${ROWS}[data-id="http"] .lo-switch.armed`).count()).toBe(0)
    expect(await page.locator(`${TABLE} .lo-restore`).isVisible()).toBe(false)
    await http.click()
    const armed = page.locator(`${ROWS}[data-id="http"] .lo-armed`)
    expect(await armed.textContent()).toBe('Press again')
    expect(await armed.isVisible()).toBe(true)
    expect((await savedOrder(app))?.includes('http:off')).toBe(true)
    expect(await page.locator(`${TABLE} .lo-warning`).isVisible()).toBe(false)
    await http.click()
    expect(await waitFor(async () => (await savedOrder(app))?.includes('http:on') === true)).toBe(true)
    expect(await waitFor(async () => await page.locator(`${TABLE} .lo-warning`).isVisible())).toBe(true)
    expect(await page.locator(`${TABLE} .lo-warning`).textContent()).toContain('marked Unprotected')
    expect(await page.locator(`${ROWS}[data-id="http"]`).evaluate((row) => row.classList.contains('unprotected'))).toBe(true)

    // Turning it off needs no second press.
    await http.click()
    expect(await waitFor(async () => (await savedOrder(app))?.includes('http:off') === true)).toBe(true)
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

it('opens the table from the address the rest of the browser points people at, under the link back to the index', async () => {
  const { app, chrome } = await launchShell({ env: REAL_IPFS_NODE })
  try {
    expect(LOAD_ORDER_PLACE.url).toBe('orivon://settings/integrations/loading')
    const page = await openIntegrations(app, chrome, '/loading')
    await page.waitForSelector(ROWS)
    expect(await page.locator(ROWS).count()).toBe(FRESH_ROW_IDS.length)
    expect(await backLink(page).isVisible()).toBe(true)
    expect(await page.locator('h2.type-title').textContent()).toBe('Loading')
    expect(page.url()).toBe(LOAD_ORDER_PLACE.url)
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

it('shows the order in Settings > Web3 as one line that follows the table, and leads to it', async () => {
  const { app, chrome } = await launchShell({ env: REAL_IPFS_NODE })
  try {
    const settings = await openSettings(app, chrome, '/web3')
    await settings.waitForSelector('#row-web3-load-order')
    const line = settings.locator('#row-web3-load-order .value')
    const said = await line.textContent()
    expect(await settings.locator('#row-web3-load-order .lo-row').count()).toBe(0)

    await settings.locator('#row-web3-load-order button', { hasText: 'Change in Integrations' }).click()
    // The Settings tab itself moves to the table: no second tab opens.
    expect(await waitFor(() => settings.url() === LOAD_ORDER_PLACE.url)).toBe(true)
    expect(app.windows().filter((w) => w.url().startsWith('orivon://settings')).length).toBe(1)
    await settings.waitForSelector(ROWS)
    // The line is the names the table gives the rows that are on, in its order, the web servers' row led by the name of its protocol.
    const names = await Promise.all(FRESH_LOAD_ORDER.filter((row) => row.mode !== 'off').map(async (row) => `${row.id === 'https' ? 'HTTPS ' : ''}${await nameOf(settings, row.id)}${row.mode === 'ask' ? ' (asks first)' : ''}`))
    expect(said).toBe(names.join(', then '))
    await setLoadRowMode(settings, 'owner', 'off')
    expect(await waitFor(async () => (await savedOrder(app))?.startsWith('owner:off') === true)).toBe(true)
    await settings.evaluate(() => { history.back() })
    await settings.waitForSelector('#row-web3-load-order .value')
    expect(await waitFor(async () => (await settings.locator('#row-web3-load-order .value').textContent())?.startsWith(`${names[1] as string}, then`) === true)).toBe(true)
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

it('puts a row\'s note under its source name and its controls under the note in a narrow window, with no sideways scroll', async () => {
  const { app, page } = await openTable()
  try {
    await app.evaluate(({ BaseWindow }) => { for (const w of BaseWindow.getAllWindows()) w.setContentSize(600, 800) })
    expect(await waitFor(async () => await page.evaluate(() => window.innerWidth) <= 600)).toBe(true)
    const rows = await page.locator(`${ROWS}[data-id="${FIRST}"]`).evaluate((row) => {
      const source = row.querySelector('.lo-source')?.getBoundingClientRect()
      const note = row.querySelector('.lo-note')?.getBoundingClientRect()
      const controls = row.querySelector('.lo-controls')?.getBoundingClientRect()
      return { sourceBottom: source?.bottom ?? 0, noteTop: note?.top ?? 0, noteBottom: note?.bottom ?? 0, controlsTop: controls?.top ?? 0, controlsRight: controls?.right ?? 0, listRight: row.getBoundingClientRect().right, scrollsSideways: document.documentElement.scrollWidth > window.innerWidth }
    })
    expect(rows.noteTop).toBeGreaterThanOrEqual(rows.sourceBottom - 1)
    expect(rows.controlsTop).toBeGreaterThanOrEqual(rows.noteBottom - 1)
    expect(rows.controlsRight).toBeLessThanOrEqual(rows.listRight)
    expect(rows.scrollsSideways).toBe(false)
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)
