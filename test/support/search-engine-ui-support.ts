// What the specs of the search bar and the engines list share: the omnibox's dropdown rows, typing in the bar, the tabs' addresses, the
// Settings page of the engines and the optional screenshots (ORIVON_UI_SHOTS_DIR writes each state in both colour schemes).
import { execFileSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import type { ElectronApplication, Page } from 'playwright'
import { expect } from 'vitest'
import { join } from 'node:path'
import { startPagesHeld, waitForStartPageLoaded } from './e2e-helpers.js'
import { activeTabInfo, delay, popoverShown, tabIds, waitFor } from './smoke-helpers.mjs'

export const SHOTS_DIR = process.env.ORIVON_UI_SHOTS_DIR

type App = ElectronApplication

export const overlayOf = (app: App): Page | undefined => app.windows().find((w) => w.url().includes('overlay=omnibox'))
export const shown = async (app: App): Promise<boolean> => await popoverShown(app, 'overlay=omnibox')
export const rowsOf = async (app: App): Promise<string[]> => await overlayOf(app)?.locator('.listbox-item').allInnerTexts() ?? []

export async function waitForRows (app: App, count = 1): Promise<string[]> {
  expect(await waitFor(async () => (await shown(app)) && (await rowsOf(app)).length >= count)).toBe(true)
  return await rowsOf(app)
}

export async function typeInBar (chrome: Page, text: string): Promise<void> {
  await chrome.click('#address')
  await chrome.keyboard.press('ControlOrMeta+A')
  await chrome.keyboard.type(text, { delay: 25 })
}

export const tabAddresses = async (app: App): Promise<string[]> =>
  await app.evaluate(({ webContents }) => webContents.getAllWebContents().map((wc) => wc.getURL()).filter((url) => url.startsWith('http://127.0.0.1')))

export async function loadInTab (app: App, chrome: Page, address: string): Promise<void> {
  await chrome.click('#address')
  await chrome.fill('#address', address)
  await chrome.press('#address', 'Enter')
  expect(await waitFor(async () => (await tabAddresses(app)).includes(address))).toBe(true)
  expect(await waitFor(async () => (await activeTabInfo(chrome)).address === address)).toBe(true)
}

export async function openTab (app: App, chrome: Page): Promise<void> {
  const before = (await tabIds(chrome)).length
  const held = await startPagesHeld(app)
  await chrome.evaluate(() => { (window as unknown as { orivonShell: { runCommand: (id: string) => void } }).orivonShell.runCommand('tab.new') })
  expect(await waitFor(async () => (await tabIds(chrome)).length === before + 1)).toBe(true)
  expect(await waitForStartPageLoaded(app, held)).toBe(true)
}

export async function openSettings (app: App, chrome: Page): Promise<Page> {
  await chrome.evaluate(() => { (window as unknown as { orivonShell: { openInternal: (page: string, path?: string) => void } }).orivonShell.openInternal('settings', '/search') })
  expect(await waitFor(() => app.windows().some((w) => w.url().startsWith('orivon://settings')))).toBe(true)
  const page = app.windows().find((w) => w.url().startsWith('orivon://settings')) as Page
  await page.waitForSelector('#row-search-engines .engine-item')
  return page
}

export const userDataOf = async (app: App): Promise<string> => await app.evaluate(({ app: electron }) => electron.getPath('userData'))

export async function shootPage (app: App, page: Page, name: string): Promise<void> {
  if (SHOTS_DIR === undefined) return
  mkdirSync(SHOTS_DIR, { recursive: true })
  for (const scheme of ['light', 'dark'] as const) {
    await app.evaluate(({ nativeTheme }, theme) => { nativeTheme.themeSource = theme }, scheme)
    await page.emulateMedia({ colorScheme: scheme })
    await delay(300)
    await page.screenshot({ path: join(SHOTS_DIR, `${name}-${scheme}.png`) })
  }
  await app.evaluate(({ nativeTheme }) => { nativeTheme.themeSource = 'system' })
  await page.emulateMedia({ colorScheme: null })
}

export async function shootDropdown (app: App, chrome: Page, name: string): Promise<void> {
  if (SHOTS_DIR === undefined) return
  mkdirSync(SHOTS_DIR, { recursive: true })
  const overlay = overlayOf(app)
  for (const scheme of ['light', 'dark'] as const) {
    await app.evaluate(({ nativeTheme }, theme) => { nativeTheme.themeSource = theme }, scheme)
    await chrome.emulateMedia({ colorScheme: scheme })
    await overlay?.emulateMedia({ colorScheme: scheme })
    await delay(400)
    execFileSync('import', ['-window', 'root', join(SHOTS_DIR, `${name}-${scheme}.png`)])
    if (overlay !== undefined) await overlay.screenshot({ path: join(SHOTS_DIR, `${name}-rows-${scheme}.png`) })
  }
  await app.evaluate(({ nativeTheme }) => { nativeTheme.themeSource = 'system' })
  await chrome.emulateMedia({ colorScheme: null })
  await overlay?.emulateMedia({ colorScheme: null })
}

export const itemNamed = (page: Page, name: string): ReturnType<Page['locator']> => page.locator('.engine-item', { has: page.locator('.engine-name', { hasText: new RegExp(`^${name}$`) }) })
export const formInput = (page: Page, label: string): ReturnType<Page['locator']> => page.locator('.engine-form .field', { hasText: label }).locator('input')
