// Integrations > Loading (the ladder of loaders, "First that answers"), in the running shell: the rows in the default order with their
// modes, the loader that answers first and the PATH strip, a drag by the number that saves the new order to the settings file at once,
// the arrows, Alt+Up / Alt+Down on a number, Escape in the middle of a drag, a settings push that arrives during a drag, the second
// press an HTTP row asks for, the link that restores the order, the address the rest of the browser points people at, and Settings >
// Web3 showing the order as a line that leads here.
// RUN THIS WITH:
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/shell-pages/e2e-settings-load-order.test.ts
import type { ElectronApplication, Locator, Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors, closeElectron, mainOutput } from '../support/launch-electron.mjs'
import { REAL_IPFS_NODE } from '../support/launch-env.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { prepareWindow } from '../support/qa-visual.js'
import { backLink, openIntegrations } from '../support/integrations-page-support.js'
import { dragBefore, ETHFS_ROW, FRESH_LOAD_ORDER, FRESH_ROW_IDS, loadRowMode, loadRowModes, savedLoadOrder, setLoadRowMode, WEB3_ROW } from '../support/load-order-support.js'
import { openSettings } from '../support/web3sites-kept-support.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { BUILTIN_ROW_IDS, LOAD_ORDER_PLACE, encodeLoadOrder } from '../../src/protocols/resolution/load-order.js'
import { GATEWAYS_ROW_ID as IPFS_GATEWAYS, NODE_ROW_ID as IPFS_NODE } from '../../src/packages/ipfs/integration/tests/ipfs-rows.test-helpers.js'
import { SWARM_ROW } from '../support/load-order-support.js'

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

const TABLE = '.load-order'
const ROWS = `${TABLE} .lo-row`

const savedOrder = savedLoadOrder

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
    expect(await page.locator(`${ROWS}.lead`).evaluateAll((rows) => rows.map((row) => (row as HTMLElement).dataset['id']))).toEqual([IPFS_NODE])
    expect(await page.locator(`${TABLE} .lo-count`).textContent()).toBe('6 of 7 on, in order')
    expect(await page.locator('.loading-rule .path-strip').getAttribute('aria-label')).toBe("Path of a request: You open a name, loaded by Orivon's IPFS node.")
    expect(await page.locator(`${ROWS}[data-id="owner"] .lo-badge`).count()).toBe(0)
    expect(await page.locator(`${ROWS}[data-id="http"] .badge.danger`).textContent()).toBe('Unprotected')
    expect(await page.locator(`${ROWS}[data-id="http"]`).evaluate((row) => row.classList.contains('off'))).toBe(true)
    expect(await page.locator(`${TABLE} .lo-warning`).isVisible()).toBe(false)
    expect(await page.locator(`${TABLE} .lo-restore`).isVisible()).toBe(false)
    expect(await page.locator(`${ROWS}[data-id="owner"] .drag-grip`).getAttribute('aria-label')).toBe('Move Site Owner Default')
    expect(await page.locator(`${ROWS}[data-id="${IPFS_GATEWAYS}"] .drag-grip`).getAttribute('aria-label')).toBe('Move Public gateways')
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

it('tells who learns what the IPFS package\'s rows fetch, in the words the package gave them: the lookup services too under the node, the gateways under theirs', async () => {
  const { app, page } = await openTable()
  try {
    const node = page.locator(`${ROWS}[data-id="${IPFS_NODE}"] .lo-note`)
    const withServices = 'Brought by ipfs.orivon.eth, which says: "verified; the IPFS peers, and the lookup services delegated-ipfs.dev and cid.contact while you allow them, see which content you open"'
    expect(await node.locator('.lo-note-text').textContent()).toBe(withServices)
    expect(await node.getAttribute('title')).toBe(withServices)
    expect(await page.locator(`${ROWS}[data-id="${IPFS_GATEWAYS}"] .lo-note-text`).textContent()).toBe('Brought by ipfs.orivon.eth, which says: "verified; the gateways see which sites you open"')
    expect(await page.locator(`${ROWS}[data-id="${SWARM_ROW}"] .lo-note-text`).textContent()).toBe('Brought by swarm.orivon.eth, which says: "verified"')
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

it('moves a row by a pointer drag of its grip and saves the new order at once, then offers to restore the recommended sequence', async () => {
  const { app, page } = await openTable()
  try {
    // A mode alone is not a change of order: the link stays hidden until a row has moved.
    await setLoadRowMode(page, IPFS_NODE, 'ask')
    expect(await waitFor(async () => (await savedOrder(app))?.includes(`${IPFS_NODE}:ask`) === true)).toBe(true)
    expect(await page.locator(`${TABLE} .lo-restore`).isVisible()).toBe(false)
    await dragBefore(page, 'https', SWARM_ROW)
    expect(await page.locator(`${ROWS}[data-id="https"]`).evaluate((row) => row.classList.contains('drag-lifted'))).toBe(true)
    expect(await page.locator(`${TABLE} .drop-line:not([hidden])`).count()).toBe(1)
    await page.mouse.up()
    const expected = ['owner', IPFS_NODE, 'https', SWARM_ROW, ETHFS_ROW, IPFS_GATEWAYS, WEB3_ROW, 'http']
    await expectOrder(page, expected)
    const moved = FRESH_LOAD_ORDER.map((row) => row.id === IPFS_NODE ? { id: row.id, mode: 'ask' as const } : row)
    expect(await waitFor(async () => (await savedOrder(app)) === encodeLoadOrder(expected.map((id) => moved.find((row) => row.id === id) as typeof moved[number])))).toBe(true)
    expect(await page.locator(`${TABLE} .drag-lifted, ${TABLE} .drop-line`).count()).toBe(0)
    expect(await page.evaluate(() => document.body.classList.contains('dragging'))).toBe(false)
    expect(await page.locator(`${TABLE} .lo-restore`).isVisible()).toBe(true)

    await page.locator(`${TABLE} .lo-restore`).click()
    // The sequence of the built-in rows comes back and the mode the person gave a row stays; a row an integration declares keeps the place it held in the list, so it does
    // not go back to where it was first put, and the rows that were moved across it need not either.
    const builtIn = async (): Promise<string[]> => (await idsOf(page)).filter((id) => (BUILTIN_ROW_IDS as readonly string[]).includes(id))
    expect(await waitFor(async () => (await builtIn()).join() === BUILTIN_ROW_IDS.join())).toBe(true)
    const restored = await idsOf(page)
    expect(restored.length).toBe(FRESH_ROW_IDS.length)
    expect([ETHFS_ROW, WEB3_ROW].every((id) => restored.includes(id))).toBe(true)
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
    expect(await up(IPFS_NODE).isDisabled()).toBe(false)
    expect(await down('https').isDisabled()).toBe(false)
    expect(await down('http').isDisabled()).toBe(true)
    await up(IPFS_GATEWAYS).click()
    const afterUp = ['owner', IPFS_NODE, SWARM_ROW, IPFS_GATEWAYS, ETHFS_ROW, WEB3_ROW, 'https', 'http']
    await expectOrder(page, afterUp)
    expect(await waitFor(async () => (await savedOrder(app))?.startsWith(`owner:on ${IPFS_NODE}:on ${SWARM_ROW}:on ${IPFS_GATEWAYS}:ask ${ETHFS_ROW}:on ${WEB3_ROW}:on`) === true)).toBe(true)
    // The count is of every place in the list: the eight sources and the two record types no source gathers yet.
    expect(await waitFor(async () => (await page.locator(`${TABLE} > [role="status"]`).textContent()) === "Public gateways moved to 4 of 10")).toBe(true)
    // The arrow that was pressed keeps the keyboard, though the row moved.
    expect(await page.evaluate(() => (document.activeElement as HTMLElement | null)?.getAttribute('aria-label'))).toBe('Move Public gateways up')
    await down(IPFS_GATEWAYS).click()
    await expectOrder(page, FRESH_ROW_IDS)
    // An arrow with nowhere to go is switched off: a step that reaches the top hands the keyboard to the arrow beside it.
    await up(IPFS_NODE).click()
    await expectOrder(page, [IPFS_NODE, 'owner', ...FRESH_ROW_IDS.slice(2)])
    expect(await up(IPFS_NODE).isDisabled()).toBe(true)
    expect(await waitFor(async () => await page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? '') === await down(IPFS_NODE).getAttribute('aria-label'))).toBe(true)
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

it('moves a row one place on Alt+Up and Alt+Down, keeps the keyboard on its number and says where it went', async () => {
  const { app, page } = await openTable()
  try {
    const grip = page.locator(`${ROWS}[data-id="${IPFS_GATEWAYS}"] .drag-grip`)
    await grip.focus()
    await page.keyboard.press('Alt+ArrowUp')
    const afterUp = ['owner', IPFS_NODE, SWARM_ROW, IPFS_GATEWAYS, ETHFS_ROW, WEB3_ROW, 'https', 'http']
    await expectOrder(page, afterUp)
    expect(await waitFor(async () => (await savedOrder(app))?.startsWith(`owner:on ${IPFS_NODE}:on ${SWARM_ROW}:on ${IPFS_GATEWAYS}:ask ${ETHFS_ROW}:on ${WEB3_ROW}:on`) === true)).toBe(true)
    expect(await page.evaluate(() => (document.activeElement as HTMLElement | null)?.getAttribute('aria-label'))).toBe('Move Public gateways')
    // The count is of every place in the list: the eight sources and the two record types no source gathers yet.
    expect(await page.locator(`${TABLE} > [role="status"]`).textContent()).toBe('Public gateways moved to 4 of 10')

    await page.keyboard.press('Alt+ArrowDown')
    await expectOrder(page, FRESH_ROW_IDS)
    expect(await page.evaluate(() => (document.activeElement as HTMLElement | null)?.getAttribute('aria-label'))).toBe('Move Public gateways')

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
    await dragBefore(page, 'https', SWARM_ROW)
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
    expect(await page.locator(`${ROWS}[data-id="${SWARM_ROW}"] .lo-note-text`).textContent()).toBe('Brought by swarm.orivon.eth, which says: "verified"')
    expect(await loadRowMode(page, SWARM_ROW)).toBe('on')
    await dragBefore(page, 'https', SWARM_ROW)
    // Another window switches the Swarm row Off, the choice the Swarm switch of Available networks makes: the push must not rebuild the list under the pointer.
    expect(await page.evaluate(async (id) => await (window as unknown as { orivonInternal: { request: (d: string, c: unknown) => Promise<unknown> } }).orivonInternal.request('integrations', { type: 'setState', id, key: 'bzz', state: 'off' }), SWARM_ROW)).toEqual({ ok: true })
    // Long enough for the push the change makes to reach the page, which holds it while a row is lifted.
    await page.waitForTimeout(300)
    expect(await loadRowMode(page, SWARM_ROW), 'the list is drawn as it was while the pointer holds a row').toBe('on')
    expect(await page.locator(`${ROWS}[data-id="https"]`).evaluate((row) => row.classList.contains('drag-lifted'))).toBe(true)
    await page.mouse.up()
    const expected = ['owner', IPFS_NODE, 'https', SWARM_ROW, ETHFS_ROW, IPFS_GATEWAYS, WEB3_ROW, 'http']
    await expectOrder(page, expected)
    expect(await waitFor(async () => await loadRowMode(page, SWARM_ROW) === 'off')).toBe(true)
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

it('changes a row\'s mode at once, and asks for a second press before the HTTP row loads anything', async () => {
  const { app, page } = await openTable()
  try {
    await setLoadRowMode(page, IPFS_NODE, 'ask')
    expect(await waitFor(async () => (await savedOrder(app))?.includes(`${IPFS_NODE}:ask`) === true)).toBe(true)
    expect(await waitFor(async () => (await modesOf(page)).includes(`${IPFS_NODE}:ask`))).toBe(true)
    // Ask first is a toggle: pressed again, the row is On.
    await page.locator(`${ROWS}[data-id="${IPFS_NODE}"] .lo-ask`).click()
    expect(await waitFor(async () => (await savedOrder(app))?.includes(`${IPFS_NODE}:on`) === true)).toBe(true)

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
    expect(await page.locator(ROWS).count()).toBe(8)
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
    expect(await line.textContent()).toBe("Site Owner Default, then Orivon's IPFS node, then Orivon's Swarm node, then Files on Ethereum, then Public gateways (asks first), then Sites on Ethereum, then HTTPS The site's server")
    expect(await settings.locator('#row-web3-load-order .lo-row').count()).toBe(0)

    await settings.locator('#row-web3-load-order button', { hasText: 'Change in Integrations' }).click()
    // The Settings tab itself moves to the table: no second tab opens.
    expect(await waitFor(() => settings.url() === LOAD_ORDER_PLACE.url)).toBe(true)
    expect(app.windows().filter((w) => w.url().startsWith('orivon://settings')).length).toBe(1)
    await settings.waitForSelector(ROWS)
    await setLoadRowMode(settings, 'owner', 'off')
    expect(await waitFor(async () => (await savedOrder(app))?.startsWith('owner:off') === true)).toBe(true)
    await settings.evaluate(() => { history.back() })
    await settings.waitForSelector('#row-web3-load-order .value')
    expect(await waitFor(async () => (await settings.locator('#row-web3-load-order .value').textContent())?.startsWith("Orivon's IPFS node, then") === true)).toBe(true)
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
    const rows = await page.locator(`${ROWS}[data-id="${IPFS_NODE}"]`).evaluate((row) => {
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
