// Integrations > Loading (Load sites from, in this order), in the running shell: the rows in the default order with their
// modes, a drag by the grip that saves the new order to the settings file at once, Alt+Up / Alt+Down on a grip, Escape in
// the middle of a drag, a settings push that arrives during a drag, the second press an HTTP row asks for, the link that
// restores the order, the address the rest of the browser points people at, and Settings > Web3 showing the order as a
// line that leads here.
// RUN THIS WITH:
//   node scripts/build-e2e.mjs && node scripts/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/shell-pages/e2e-settings-load-order.test.ts
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors, closeElectron, mainOutput } from '../support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { openIntegrations } from '../support/integrations-page-support.js'
import { openSettings } from '../support/web3sites-kept-support.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { BUILTIN_ROW_IDS, DEFAULT_LOAD_ORDER, LOAD_ORDER_PLACE, encodeLoadOrder } from '../../src/protocols/resolution/load-order.js'

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

const DEFAULT_IDS: readonly string[] = BUILTIN_ROW_IDS
const TABLE = '.load-order'
const ROWS = `${TABLE} .lo-row`

async function savedOrder (app: ElectronApplication): Promise<string | undefined> {
  const userData = await app.evaluate(({ app: electron }) => electron.getPath('userData'))
  try {
    const parsed = JSON.parse(readFileSync(join(userData, 'settings.json'), 'utf8')) as { values?: Record<string, unknown>, settings?: Record<string, unknown> }
    const values = parsed.values ?? parsed.settings ?? (parsed as Record<string, unknown>)
    const order = values['web3.loadOrder']
    return typeof order === 'string' ? order : undefined
  } catch {
    return undefined
  }
}

const idsOf = async (page: Page): Promise<string[]> => await page.locator(ROWS).evaluateAll((rows) => rows.map((row) => (row as HTMLElement).dataset['id'] ?? ''))

const modesOf = async (page: Page): Promise<string[]> => await page.locator(ROWS).evaluateAll((rows) => rows.map((row) => `${(row as HTMLElement).dataset['id'] ?? ''}:${row.querySelector('.segmented [aria-pressed="true"]')?.textContent?.toLowerCase() ?? ''}`))

async function openTable (): Promise<{ app: ElectronApplication, chrome: Page, page: Page }> {
  const { app, chrome } = await launchShell()
  const page = await openIntegrations(app, chrome, '/loading')
  await page.waitForSelector(ROWS)
  // The pointer reaches only what is on screen: the whole table is brought up under the top of the page.
  await page.evaluate(() => { document.querySelector('.load-order')?.scrollIntoView({ block: 'start' }) })
  return { app, chrome, page }
}

/** Presses on the grip of `id`, moves past the drag threshold and on to the upper edge of `onto`, and returns before the release. */
async function dragBefore (page: Page, id: string, onto: string): Promise<void> {
  const grip = await page.locator(`${ROWS}[data-id="${id}"] .drag-grip`).boundingBox()
  const target = await page.locator(`${ROWS}[data-id="${onto}"]`).boundingBox()
  if (grip === null || target === null) throw new Error('the table is not drawn')
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2)
  await page.mouse.down()
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2 - 12, { steps: 3 })
  await page.mouse.move(grip.x + grip.width / 2, target.y + 4, { steps: 8 })
}

it('lists the six rows in the default order, each with its mode, the HTTP row marked Unprotected and off, and no restore link', async () => {
  const { app, page } = await openTable()
  try {
    expect(await idsOf(page)).toEqual(DEFAULT_IDS)
    expect(await modesOf(page)).toEqual(DEFAULT_LOAD_ORDER.map((row) => `${row.id}:${row.mode}`))
    expect(await page.locator(`${ROWS}[data-id="owner"] .segmented button`).allTextContents()).toEqual(['On', 'Off'])
    expect(await page.locator(`${ROWS}[data-id="https"] .segmented button`).allTextContents()).toEqual(['On', 'Ask', 'Off'])
    expect(await page.locator(`${ROWS}[data-id="owner"] .lo-badge`).count()).toBe(0)
    expect(await page.locator(`${ROWS}[data-id="http"] .badge.danger`).textContent()).toBe('Unprotected')
    expect(await page.locator(`${ROWS}[data-id="http"]`).evaluate((row) => row.classList.contains('off'))).toBe(true)
    expect(await page.locator(`${TABLE} .lo-warning`).isVisible()).toBe(false)
    expect(await page.locator(`${TABLE} .lo-restore`).isVisible()).toBe(false)
    expect(await page.locator(`${ROWS}[data-id="owner"] .drag-grip`).getAttribute('aria-label')).toBe('Move Site Owner Default')
    expect(await page.locator(`${ROWS}[data-id="ipfs-gateways"] .drag-grip`).getAttribute('aria-label')).toBe('Move IPFS Public gateways')
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

it('tells who learns what the IPFS node fetches: the lookup services too while they are asked, the peers alone once the setting is off', async () => {
  const { app, page } = await openTable()
  try {
    const note = page.locator(`${ROWS}[data-id="ipfs-node"] .lo-note`)
    const withServices = 'Verified. Runs on this computer; the IPFS peers and the lookup services delegated-ipfs.dev and cid.contact see which content you open'
    expect(await note.locator('.lo-note-text').textContent()).toBe(withServices)
    expect(await note.getAttribute('title')).toBe(withServices)
    await page.evaluate(async () => await (window as unknown as { orivonInternal: { request: (d: string, c: unknown) => Promise<unknown> } }).orivonInternal.request('settings', { type: 'set', key: 'web3.ipfsLookupService', value: false }))
    const peersOnly = 'Verified. Runs on this computer; the IPFS peers it asks see which content you open'
    expect(await waitFor(async () => (await note.locator('.lo-note-text').textContent()) === peersOnly)).toBe(true)
    expect(await note.getAttribute('title')).toBe(peersOnly)
    expect(await page.locator(`${ROWS}[data-id="swarm-node"] .lo-note-text`).textContent()).toBe('Verified. Runs on this computer')
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

it('moves a row by a pointer drag of its grip and saves the new order at once, then offers to restore the recommended sequence', async () => {
  const { app, page } = await openTable()
  try {
    // A mode alone is not a change of order: the link stays hidden until a row has moved.
    await page.locator(`${ROWS}[data-id="ipfs-node"] .segmented button`, { hasText: 'Ask' }).click()
    expect(await waitFor(async () => (await savedOrder(app))?.includes('ipfs-node:ask') === true)).toBe(true)
    expect(await page.locator(`${TABLE} .lo-restore`).isVisible()).toBe(false)
    await dragBefore(page, 'https', 'swarm-node')
    expect(await page.locator(`${ROWS}[data-id="https"]`).evaluate((row) => row.classList.contains('drag-lifted'))).toBe(true)
    expect(await page.locator(`${TABLE} .drop-line:not([hidden])`).count()).toBe(1)
    await page.mouse.up()
    const expected = ['owner', 'ipfs-node', 'https', 'swarm-node', 'ipfs-gateways', 'http']
    expect(await waitFor(async () => (await idsOf(page)).join() === expected.join())).toBe(true)
    const moved = DEFAULT_LOAD_ORDER.map((row) => row.id === 'ipfs-node' ? { id: row.id, mode: 'ask' as const } : row)
    expect(await waitFor(async () => (await savedOrder(app)) === encodeLoadOrder(expected.map((id) => moved.find((row) => row.id === id) as typeof moved[number])))).toBe(true)
    expect(await page.locator(`${TABLE} .drag-lifted, ${TABLE} .drop-line`).count()).toBe(0)
    expect(await page.evaluate(() => document.body.classList.contains('dragging'))).toBe(false)
    expect(await page.locator(`${TABLE} .lo-restore`).isVisible()).toBe(true)

    await page.locator(`${TABLE} .lo-restore`).click()
    expect(await waitFor(async () => (await idsOf(page)).join() === DEFAULT_IDS.join())).toBe(true)
    // The sequence comes back and the mode the person gave a row stays.
    expect(await waitFor(async () => (await savedOrder(app)) === encodeLoadOrder(moved))).toBe(true)
    expect(await modesOf(page)).toEqual(moved.map((row) => `${row.id}:${row.mode}`))
    expect(await page.locator(`${TABLE} .lo-restore`).isVisible()).toBe(false)
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

it('moves a row one place on Alt+Up and Alt+Down, keeps the keyboard on its grip and says where it went', async () => {
  const { app, page } = await openTable()
  try {
    const grip = page.locator(`${ROWS}[data-id="ipfs-gateways"] .drag-grip`)
    await grip.focus()
    await page.keyboard.press('Alt+ArrowUp')
    const afterUp = ['owner', 'ipfs-node', 'ipfs-gateways', 'swarm-node', 'https', 'http']
    expect(await waitFor(async () => (await idsOf(page)).join() === afterUp.join())).toBe(true)
    expect(await waitFor(async () => (await savedOrder(app))?.startsWith('owner:on ipfs-node:on ipfs-gateways:ask swarm-node:on') === true)).toBe(true)
    expect(await page.evaluate(() => (document.activeElement as HTMLElement | null)?.getAttribute('aria-label'))).toBe('Move IPFS Public gateways')
    expect(await page.locator(`${TABLE} > [role="status"]`).textContent()).toBe('IPFS Public gateways moved to 3 of 6')

    await page.keyboard.press('Alt+ArrowDown')
    expect(await waitFor(async () => (await idsOf(page)).join() === DEFAULT_IDS.join())).toBe(true)
    expect(await page.evaluate(() => (document.activeElement as HTMLElement | null)?.getAttribute('aria-label'))).toBe('Move IPFS Public gateways')

    // At the top there is nowhere further to go: it says so and the order stays.
    const first = page.locator(`${ROWS}[data-id="owner"] .drag-grip`)
    await first.focus()
    await page.keyboard.press('Alt+ArrowUp')
    expect(await waitFor(async () => (await page.locator(`${TABLE} > [role="status"]`).textContent()) === 'Site Owner Default is already first')).toBe(true)
    expect(await idsOf(page)).toEqual(DEFAULT_IDS)
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

it('leaves the order alone when Escape ends a drag', async () => {
  const { app, page } = await openTable()
  try {
    await dragBefore(page, 'http', 'owner')
    expect(await page.evaluate(() => document.body.classList.contains('dragging'))).toBe(true)
    await page.keyboard.press('Escape')
    await page.mouse.up()
    expect(await waitFor(async () => await page.locator(`${TABLE} .drag-lifted`).count() === 0)).toBe(true)
    expect(await page.evaluate(() => document.body.classList.contains('dragging'))).toBe(false)
    expect(await idsOf(page)).toEqual(DEFAULT_IDS)
    expect(await savedOrder(app)).toBeUndefined()
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

it('keeps a drag going when a settings push arrives, and draws the push once the drag has ended', async () => {
  const { app, page } = await openTable()
  try {
    expect(await page.locator(`${ROWS}[data-id="swarm-node"] .lo-note-text`).textContent()).toBe('Verified. Runs on this computer')
    await dragBefore(page, 'https', 'swarm-node')
    // Another window changes a setting the page shows: the push must not rebuild the list under the pointer.
    await page.evaluate(async () => await (window as unknown as { orivonInternal: { request: (d: string, c: unknown) => Promise<unknown> } }).orivonInternal.request('settings', { type: 'set', key: 'web3.swarmNode', value: false }))
    expect(await page.locator(`${ROWS}[data-id="swarm-node"] .lo-note-text`).textContent()).toBe('Verified. Runs on this computer')
    expect(await page.locator(`${ROWS}[data-id="https"]`).evaluate((row) => row.classList.contains('drag-lifted'))).toBe(true)
    await page.mouse.up()
    const expected = ['owner', 'ipfs-node', 'https', 'swarm-node', 'ipfs-gateways', 'http']
    expect(await waitFor(async () => (await idsOf(page)).join() === expected.join())).toBe(true)
    expect(await waitFor(async () => (await page.locator(`${ROWS}[data-id="swarm-node"] .lo-note-text`).textContent()) === 'The Swarm node is switched off below, so this row loads nothing')).toBe(true)
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

it('changes a row\'s mode at once, and asks for a second press before the HTTP row loads anything', async () => {
  const { app, page } = await openTable()
  try {
    await page.locator(`${ROWS}[data-id="ipfs-node"] .segmented button`, { hasText: 'Ask' }).click()
    expect(await waitFor(async () => (await savedOrder(app))?.includes('ipfs-node:ask') === true)).toBe(true)
    expect(await waitFor(async () => (await modesOf(page)).includes('ipfs-node:ask'))).toBe(true)

    const on = page.locator(`${ROWS}[data-id="http"] .segmented button`, { hasText: /^On$/ })
    await on.click()
    expect(await page.locator(`${ROWS}[data-id="http"] .segmented button.armed`).count()).toBe(1)
    await page.keyboard.press('Escape')
    expect(await page.locator(`${ROWS}[data-id="http"] .segmented button.armed`).count()).toBe(0)
    expect(await page.locator(`${TABLE} .lo-restore`).isVisible()).toBe(false)
    await on.click()
    const armed = page.locator(`${ROWS}[data-id="http"] .segmented button.armed`)
    expect(await armed.textContent()).toBe('Press again')
    expect((await savedOrder(app))?.includes('http:off')).toBe(true)
    expect(await page.locator(`${TABLE} .lo-warning`).isVisible()).toBe(false)
    await armed.click()
    expect(await waitFor(async () => (await savedOrder(app))?.includes('http:on') === true)).toBe(true)
    expect(await waitFor(async () => await page.locator(`${TABLE} .lo-warning`).isVisible())).toBe(true)
    expect(await page.locator(`${TABLE} .lo-warning`).textContent()).toContain('marked Unprotected')
    expect(await page.locator(`${ROWS}[data-id="http"]`).evaluate((row) => row.classList.contains('unprotected'))).toBe(true)

    // Turning it off needs no second press.
    await page.locator(`${ROWS}[data-id="http"] .segmented button`, { hasText: /^Off$/ }).click()
    expect(await waitFor(async () => (await savedOrder(app))?.includes('http:off') === true)).toBe(true)
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

it('opens the table from the address the rest of the browser points people at, with Loading lit in the sidebar', async () => {
  const { app, chrome } = await launchShell()
  try {
    expect(LOAD_ORDER_PLACE.url).toBe('orivon://integrations/loading')
    const page = await openIntegrations(app, chrome, new URL(LOAD_ORDER_PLACE.url).pathname)
    await page.waitForSelector(ROWS)
    expect(await page.locator(ROWS).count()).toBe(6)
    expect(await page.locator('.side-item[aria-current="page"]').textContent()).toContain('Loading')
    expect(await page.locator('h2.type-title').textContent()).toBe('Loading')
    expect(new URL(page.url()).pathname).toBe('/loading')
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

it('shows the order in Settings > Web3 as one line that follows the table, and leads to it', async () => {
  const { app, chrome } = await launchShell()
  try {
    const settings = await openSettings(app, chrome, '/web3')
    await settings.waitForSelector('#row-web3-load-order')
    const line = settings.locator('#row-web3-load-order .value')
    expect(await line.textContent()).toBe("Site Owner Default, then Orivon's IPFS node, then Orivon's Swarm node, then IPFS Public gateways (asks first), then HTTPS The site's server")
    expect(await settings.locator('#row-web3-load-order .lo-row').count()).toBe(0)

    await settings.locator('#row-web3-load-order button', { hasText: 'Change in Integrations' }).click()
    expect(await waitFor(() => app.windows().some((w) => w.url().startsWith(LOAD_ORDER_PLACE.url)))).toBe(true)
    const table = app.windows().find((w) => w.url().startsWith(LOAD_ORDER_PLACE.url)) as Page
    await table.waitForSelector(ROWS)
    await table.locator(`${ROWS}[data-id="owner"] .segmented button`, { hasText: /^Off$/ }).click()
    expect(await waitFor(async () => (await savedOrder(app))?.startsWith('owner:off') === true)).toBe(true)
    expect(await waitFor(async () => (await line.textContent())?.startsWith("Orivon's IPFS node, then") === true)).toBe(true)
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

it('puts a row\'s note under its source name in a narrow window, with no sideways scroll', async () => {
  const { app, page } = await openTable()
  try {
    await app.evaluate(({ BaseWindow }) => { for (const w of BaseWindow.getAllWindows()) w.setContentSize(600, 800) })
    expect(await waitFor(async () => await page.evaluate(() => window.innerWidth) <= 600)).toBe(true)
    const rows = await page.locator(`${ROWS}[data-id="ipfs-node"]`).evaluate((row) => {
      const source = row.querySelector('.lo-source')?.getBoundingClientRect()
      const note = row.querySelector('.lo-note')?.getBoundingClientRect()
      const seg = row.querySelector('.segmented')?.getBoundingClientRect()
      return { sourceBottom: source?.bottom ?? 0, noteTop: note?.top ?? 0, segRight: seg?.right ?? 0, listRight: row.getBoundingClientRect().right, scrollsSideways: document.documentElement.scrollWidth > window.innerWidth }
    })
    expect(rows.noteTop).toBeGreaterThanOrEqual(rows.sourceBottom - 1)
    expect(rows.segRight).toBeLessThanOrEqual(rows.listRight)
    expect(rows.scrollsSideways).toBe(false)
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)
