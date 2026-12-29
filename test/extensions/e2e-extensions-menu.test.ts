// The Extensions button and its menu end to end: the button shows by setting, the menu lists every enabled
// extension, pinning moves an extension on and off the toolbar (and what chrome.action.getUserSettings
// answers), a row runs the extension from the menu, the keyboard operates all of it, the right-click menu of
// a toolbar icon is Orivon's, an extension a site carries has Remove in both menus as any other has, and the choice survives a restart.
//
// Set ORIVON_SHOTS_DIR to also write screenshots of each surface in both colour schemes.
import { afterAll, expect, it } from 'vitest'
import { mkdirSync, writeFileSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import type { InstalledExtension } from '../../src/main/extensions/registry.js'
import { serializeRegistry } from '../../src/main/extensions/registry.js'
import { readRegistry } from '../../src/main/extensions/registry-runner.js'
import { assertNoElectronSurvivors, closeElectron, launchElectron, profileDirOf } from '../support/launch-electron.mjs'
import { delay, evaluateRetrying, findChrome, HERMETIC_RESOLVER, popoverShown, waitFor } from '../support/smoke-helpers.mjs'
import { seedFixture } from '../support/extensions-fixtures.js'
import { closePopup, openExtensionPage, popupView, rpc, waitForExtensionsPage, waitRecovered } from './extensions-e2e-helpers.js'

const SHOTS = process.env['ORIVON_SHOTS_DIR']
const TEST_TIMEOUT_MS = 240_000
const POPUP_NAME = 'Orivon E2E Action Popup'
const SWEEP_NAME = 'Orivon E2E API Sweep'
const CARRIER_ORIGIN = 'https://carrier.example'

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

async function shoot (pages: Page[], name: string, clip?: { x: number, y: number, width: number, height: number }): Promise<void> {
  if (SHOTS === undefined) return
  mkdirSync(SHOTS, { recursive: true })
  for (const scheme of ['light', 'dark'] as const) {
    for (const page of pages) await page.emulateMedia({ colorScheme: scheme })
    await delay(300)
    await pages[0]?.screenshot({ path: join(SHOTS, `${name}-${scheme}.png`), ...(clip === undefined ? {} : { clip }) })
  }
  for (const page of pages) await page.emulateMedia({ colorScheme: null })
}

const overlayOf = (app: ElectronApplication): Page | undefined => app.windows().find((w) => w.url().includes('overlay=extensions-menu'))
const menuShown = async (app: ElectronApplication): Promise<boolean> => await popoverShown(app, 'overlay=extensions-menu')

/** Seeds the fixture `slot` as a profile holds an extension a Web3site carried to it: the same files, recorded with the site that carries it and its way of updating. Returns the extension's id. */
function seedCarried (userDataDir: string, slot: string): string {
  const id = seedFixture(userDataDir, slot)
  const entries = readRegistry(userDataDir).map((entry): InstalledExtension => entry.id !== id
    ? entry
    : { ...entry, source: { kind: 'site', origin: CARRIER_ORIGIN, declarationId: slot, crxPath: `${slot}.crx`, hash: 'c'.repeat(64) }, updater: { kind: 'site' } })
  writeFileSync(join(userDataDir, 'extensions', 'registry.json'), serializeRegistry(entries))
  return id
}

async function launched (options: { seed?: (dir: string) => void | Promise<void>, args?: string[], reuseProfile?: string }): Promise<{ app: ElectronApplication, chrome: Page }> {
  const app = await launchElectron({
    appPath: '.',
    args: [HERMETIC_RESOLVER, ...(options.args ?? [])],
    sandbox: true,
    ...(options.reuseProfile === undefined ? {} : { reuseProfile: options.reuseProfile }),
    ...(options.seed === undefined ? {} : { seedProfile: async (dir: string) => { await options.seed?.(dir) } })
  })
  expect(await waitFor(() => { try { findChrome(app); return true } catch { return false } })).toBe(true)
  return { app, chrome: findChrome(app) }
}

/** The ids of the toolbar's own icons (<browser-action-list>'s shadow DOM). */
const toolbarIds = async (chrome: Page): Promise<string[]> => await evaluateRetrying(chrome, () =>
  Array.from(document.querySelector('browser-action-list')?.shadowRoot?.querySelectorAll('.action') ?? []).map((el) => el.id))

const buttonShown = async (chrome: Page): Promise<boolean> => await evaluateRetrying(chrome, () => {
  const button = document.getElementById('extensions-menu-btn')
  return button !== null && !button.hidden && button.getBoundingClientRect().width > 0
})

async function openMenu (app: ElectronApplication, chrome: Page): Promise<Page> {
  await chrome.click('#extensions-menu-btn')
  expect(await waitFor(async () => await menuShown(app))).toBe(true)
  expect(await waitFor(() => overlayOf(app) !== undefined)).toBe(true)
  const page = overlayOf(app) as Page
  await page.waitForSelector('.em .em-head')
  return page
}

const pinState = async (menu: Page, id: string): Promise<string | null> => await menu.locator(`[data-key="pin:${id}"]`).getAttribute('aria-checked', { timeout: 2_000 }).catch(() => null)

it('lists the extensions, pins and unpins them, runs one from the menu, and keeps the choice across a restart', async () => {
  let popupId = ''
  let sweepId = ''
  const first = await launched({ seed: (dir) => { popupId = seedFixture(dir, 'action-popup'); sweepId = seedFixture(dir, 'api-sweep') } })
  const { app, chrome } = first
  const dir = profileDirOf(app) as string
  try {
    expect(await waitFor(async () => (await app.evaluate(({ session }) => session.defaultSession.extensions.getAllExtensions().length)) === 2)).toBe(true)

    // The button shows, and both extensions are on the toolbar by default.
    expect(await waitFor(async () => await buttonShown(chrome))).toBe(true)
    expect(await waitFor(async () => (await toolbarIds(chrome)).length === 2)).toBe(true)
    expect(await chrome.getAttribute('#extensions-menu-btn', 'aria-haspopup')).toBe('menu')
    await shoot([chrome], 'toolbar-two-pinned', { x: 0, y: 0, width: 1280, height: 104 })

    // The menu: two rows, named, both pinned.
    let menu = await openMenu(app, chrome)
    expect(await menu.locator('.em-row .item-title').allTextContents()).toEqual([POPUP_NAME, SWEEP_NAME])
    expect(await pinState(menu, popupId)).toBe('true')
    expect(await pinState(menu, sweepId)).toBe('true')
    expect(await chrome.getAttribute('#extensions-menu-btn', 'aria-expanded')).toBe('true')
    expect(await menu.locator('.em-manage').textContent()).toContain('Manage extensions')
    await shoot([menu], 'menu-two-rows')

    // More: its lines, and the armed Remove (not clicked a second time).
    await menu.click(`[data-key="more:${popupId}"]`)
    expect(await menu.locator('.em-more-item .item-title').allTextContents()).toEqual(['Options', 'Unpin from toolbar', 'Manage extension', 'Remove from Orivon'])
    await shoot([menu], 'menu-more')
    await menu.click('.em-more-item.danger')
    expect(await menu.locator('.em-more-item.danger .item-title').textContent()).toBe('Click again to remove')
    await shoot([menu], 'menu-remove-armed')
    await menu.keyboard.press('Escape')
    expect(await menu.locator('.em-row').count()).toBe(2)
    expect(await menuShown(app)).toBe(true)

    // Unpinning the sweep takes its icon off the toolbar and getUserSettings says so.
    await menu.click(`[data-key="pin:${sweepId}"]`)
    expect(await waitFor(async () => await pinState(menu, sweepId) === 'false')).toBe(true)
    expect(await waitFor(async () => (await toolbarIds(chrome)).join() === popupId)).toBe(true)
    await waitRecovered(app)
    const page = await openExtensionPage(app, sweepId, 'page.html')
    const settings = await rpc(app, page, 'chrome.action.getUserSettings')
    expect(settings).toEqual({ ok: true, result: { isOnToolbar: false } })
    await shoot([menu], 'menu-one-unpinned')

    // Unpinned, it still runs from its row: the popup opens, the menu is gone and the popup is on screen.
    await menu.click(`[data-key="pin:${popupId}"]`)
    expect(await waitFor(async () => (await toolbarIds(chrome)).length === 0)).toBe(true)
    await menu.click(`[data-key="main:${popupId}"]`)
    const popupOpened = async (): Promise<boolean> => await popupView(app, popupId) !== null
    expect(await waitFor(popupOpened)).toBe(true)
    expect(await waitFor(async () => !(await menuShown(app)))).toBe(true)
    const placed = await popupView(app, popupId)
    expect(placed).not.toBeNull()
    if (placed !== null) {
      // Inside the window, in content coordinates, and below the toolbar (e2e-extensions-popup-placement.test.ts
      // checks it against the Extensions button).
      expect(placed.bounds.x).toBeGreaterThanOrEqual(0)
      expect(placed.bounds.x + placed.bounds.width).toBeLessThanOrEqual(placed.content.width)
      expect(placed.bounds.y).toBeGreaterThan(0)
    }
    expect(await waitFor(async () => !(await menuShown(app)))).toBe(true)
    await delay(800)
    expect(await popupOpened()).toBe(true)
    await closePopup(app, popupId)

    // The command opens the menu; Down, Right, Enter pin the first row again.
    await chrome.evaluate(() => { (window as unknown as { orivonShell: { runCommand: (id: string) => void } }).orivonShell.runCommand('extensions.menu') })
    expect(await waitFor(async () => await menuShown(app))).toBe(true)
    expect(await waitFor(() => overlayOf(app) !== undefined)).toBe(true)
    menu = overlayOf(app) as Page
    await menu.waitForSelector('.em-row')
    await menu.keyboard.press('ArrowDown')
    expect(await menu.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset['key'])).toBe(`main:${popupId}`)
    await menu.keyboard.press('ArrowRight')
    expect(await menu.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset['key'])).toBe(`pin:${popupId}`)
    await menu.keyboard.press('Enter')
    expect(await waitFor(async () => (await toolbarIds(chrome)).join() === popupId)).toBe(true)
    expect(await pinState(menu, popupId)).toBe('true')
    // Right again reaches More, Left comes back, and a letter jumps to the row that starts with it.
    await menu.keyboard.press('ArrowRight')
    expect(await menu.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset['key'])).toBe(`more:${popupId}`)
    await menu.keyboard.press('ArrowLeft')
    await menu.keyboard.press('o')
    expect(await menu.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset['key'])).toMatch(/^main:/)
    await menu.keyboard.press('End')
    expect(await menu.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset['key'])).toBe('manage')
    // The command again closes it; focus is back with the button's window.
    await chrome.evaluate(() => { (window as unknown as { orivonShell: { runCommand: (id: string) => void } }).orivonShell.runCommand('extensions.menu') })
    expect(await waitFor(async () => !(await menuShown(app)))).toBe(true)
    expect(await chrome.getAttribute('#extensions-menu-btn', 'aria-expanded')).toBe('false')

    // The right-click menu of a toolbar icon is Orivon's (a native menu: its popup is replaced, never shown).
    await app.evaluate(({ Menu }) => {
      const g = globalThis as { __menus?: unknown[] }
      g.__menus = []
      Menu.prototype.popup = function (this: Electron.Menu) { g.__menus?.push(this) }
    })
    await chrome.click(`#${popupId}`, { button: 'right' })
    expect(await waitFor(async () => await app.evaluate(() => ((globalThis as { __menus?: unknown[] }).__menus ?? []).length > 0))).toBe(true)
    const labels = await app.evaluate(() => ((globalThis as { __menus?: Array<{ items: Array<{ label: string, type: string, enabled: boolean }> }> }).__menus ?? [])[0]?.items.map((item) => (item.type === 'separator' ? '-' : `${item.label}${item.enabled ? '' : ' (off)'}`)))
    expect(labels).toEqual([`${POPUP_NAME} (off)`, '-', 'Options', 'Unpin from Toolbar', 'Manage Extension', 'Remove from Orivon…'])
    await app.evaluate(() => { const menus = (globalThis as { __menus?: Array<{ items: Array<{ label: string, click: () => void }> }> }).__menus ?? []; menus[0]?.items.find((item) => item.label === 'Manage Extension')?.click() })
    expect(await waitFor(() => app.windows().some((w) => w.url().includes(`orivon://settings/integrations/type/extension/details?id=${popupId}`)))).toBe(true)

    // The pins are on disk before the next launch.
    const prefsFile = join(dir, 'extensions', 'prefs.json')
    const pinnedOnDisk = async (): Promise<unknown> => { try { return (JSON.parse(await readFile(prefsFile, 'utf8')) as { extensions: Record<string, { pinned: boolean }> }).extensions[sweepId]?.pinned } catch { return undefined } }
    expect(await waitFor(async () => await pinnedOnDisk() === false)).toBe(true)
  } finally {
    await closeElectron(app, { keepProfile: true })
  }

  // Next launch: the same pins, and the button hidden by its setting.
  await writeFile(join(dir, 'settings.json'), JSON.stringify({ version: 1, values: { 'toolbar.extensions': 'never' } }))
  const second = await launched({ reuseProfile: dir })
  try {
    expect(await waitFor(async () => (await toolbarIds(second.chrome)).join() === popupId)).toBe(true)
    expect(await buttonShown(second.chrome)).toBe(false)
    expect(second.app.windows().some((w) => w.url().includes('overlay=extensions-menu'))).toBe(false)
  } finally {
    await closeElectron(second.app)
  }
}, TEST_TIMEOUT_MS)

it('draws Remove for an extension a site carries, as for any other extension, in the menu and in the right-click menu of its icon', async () => {
  let popupId = ''
  let carriedId = ''
  const { app, chrome } = await launched({ seed: (dir) => { popupId = seedFixture(dir, 'action-popup'); carriedId = seedCarried(dir, 'api-sweep') } })
  try {
    expect(await waitFor(async () => (await app.evaluate(({ session }) => session.defaultSession.extensions.getAllExtensions().length)) === 2)).toBe(true)
    expect(await waitFor(async () => (await toolbarIds(chrome)).length === 2)).toBe(true)

    // The menu lists both; More has a Remove for each, and Manage.
    const menu = await openMenu(app, chrome)
    expect(await menu.locator('.em-row').count()).toBe(2)
    await menu.click(`[data-key="more:${popupId}"]`)
    expect(await menu.locator('.em-more-item .item-title').allTextContents()).toContain('Remove from Orivon')
    await menu.keyboard.press('Escape')
    await menu.click(`[data-key="more:${carriedId}"]`)
    const carried = await menu.locator('.em-more-item .item-title').allTextContents()
    expect(carried).toContain('Manage extension')
    expect(carried).toContain('Remove from Orivon')
    expect(await menu.locator('.em-more-item.danger').count()).toBe(1)
    await shoot([menu], 'menu-more-carried')
    await chrome.evaluate(() => { (window as unknown as { orivonShell: { runCommand: (id: string) => void } }).orivonShell.runCommand('extensions.menu') })
    expect(await waitFor(async () => !(await menuShown(app)))).toBe(true)

    // The right-click menu of each icon is a native menu: its popup is replaced, never shown.
    await app.evaluate(({ Menu }) => {
      const g = globalThis as { __menus?: unknown[] }
      g.__menus = []
      Menu.prototype.popup = function (this: Electron.Menu) { g.__menus?.push(this) }
    })
    const labelsOfIcon = async (id: string, nth: number): Promise<string[]> => {
      await chrome.click(`#${id}`, { button: 'right' })
      expect(await waitFor(async () => await app.evaluate((_electron, count) => ((globalThis as { __menus?: unknown[] }).__menus ?? []).length > count, nth))).toBe(true)
      return await app.evaluate((_electron, index) => ((globalThis as { __menus?: Array<{ items: Array<{ label: string, type: string }> }> }).__menus ?? [])[index]?.items.map((item) => (item.type === 'separator' ? '-' : item.label)) ?? [], nth)
    }
    expect(await labelsOfIcon(popupId, 0)).toContain('Remove from Orivon…')
    const carriedIcon = await labelsOfIcon(carriedId, 1)
    expect(carriedIcon).toContain('Manage Extension')
    expect(carriedIcon).toContain('Remove from Orivon…')
  } finally {
    await closeElectron(app)
  }
}, TEST_TIMEOUT_MS)

it('shows an empty menu with only the way to manage extensions when the button is always shown and nothing is installed', async () => {
  const { app, chrome } = await launched({ seed: async (dir) => { await writeFile(join(dir, 'settings.json'), JSON.stringify({ version: 1, values: { 'toolbar.extensions': 'always' } })) } })
  try {
    expect(await waitFor(async () => await buttonShown(chrome))).toBe(true)
    const menu = await openMenu(app, chrome)
    expect(await menu.locator('.empty-state').textContent()).toContain('Extensions you add appear here.')
    expect(await menu.locator('.empty-state .link-btn').count()).toBe(0)
    expect(await menu.locator('.em-row').count()).toBe(0)
    await shoot([menu], 'menu-empty')
    // Down reaches Manage extensions, the only control.
    await menu.keyboard.press('ArrowDown')
    expect(await menu.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset['key'])).toBe('manage')
    await menu.click('.em-manage')
    await waitForExtensionsPage(app)
  } finally {
    await closeElectron(app)
  }
}, TEST_TIMEOUT_MS)

it('has no button in a private window that runs no extension, and none under the auto setting without an extension', async () => {
  const withNone = await launched({ seed: async (dir) => { await writeFile(join(dir, 'settings.json'), JSON.stringify({ version: 1, values: { 'toolbar.extensions': 'auto' } })) } })
  try {
    await delay(1_000)
    expect(await buttonShown(withNone.chrome)).toBe(false)
  } finally {
    await closeElectron(withNone.app)
  }
  const priv = await launched({ args: ['--orivon-private'], seed: async (dir) => { await writeFile(join(dir, 'settings.json'), JSON.stringify({ version: 1, values: { 'toolbar.extensions': 'always' } })) } })
  try {
    await delay(1_000)
    expect(await buttonShown(priv.chrome)).toBe(false)
  } finally {
    await closeElectron(priv.app)
  }
}, TEST_TIMEOUT_MS)
