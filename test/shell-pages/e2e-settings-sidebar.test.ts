// Settings' sidebar and the sections' arrangement: the addresses of the sections folded into Behavior and Appearance still open what they held, at
// their group, and the sidebar's width is dragged, moved by keys, reset, kept and left alone in the narrow layout. Set ORIVON_UI_SHOTS_DIR to also
// write screenshots of the sidebar in both themes.
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors, closeElectron, launchElectron, mainOutput } from '../support/launch-electron.mjs'
import { delay, findChrome, HERMETIC_RESOLVER, waitFor, waitForTab } from '../support/smoke-helpers.mjs'

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

const TEST_TIMEOUT_MS = 90_000
const SHOTS_DIR = process.env['ORIVON_UI_SHOTS_DIR']

async function launched (): Promise<{ app: ElectronApplication, chrome: Page }> {
  const app = await launchElectron({ appPath: '.', args: [HERMETIC_RESOLVER] })
  expect(await waitFor(() => { try { findChrome(app); return true } catch { return false } })).toBe(true)
  await resizeTo(app, 1280, 800)
  return { app, chrome: findChrome(app) }
}

async function resizeTo (app: ElectronApplication, width: number, height: number): Promise<void> {
  await app.evaluate(({ BaseWindow }, [w, h]) => { BaseWindow.getAllWindows()[0]?.setSize(w as number, h as number) }, [width, height])
  await delay(500)
}

const settingsPage = (app: ElectronApplication): Page | undefined => app.windows().find((w) => w.url().startsWith('orivon://settings'))

async function openSettings (app: ElectronApplication, chrome: Page, path: string): Promise<Page> {
  await chrome.evaluate((at) => { (window as unknown as { orivonShell: { openInternal: (page: string, path?: string) => void } }).orivonShell.openInternal('settings', at) }, path)
  expect(await waitFor(() => settingsPage(app) !== undefined)).toBe(true)
  const page = settingsPage(app) as Page
  await page.waitForSelector('.layout')
  return page
}

async function shoot (page: Page, name: string): Promise<void> {
  if (SHOTS_DIR === undefined) return
  await mkdir(SHOTS_DIR, { recursive: true })
  await page.mouse.move(900, 12)
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme })
    await delay(300)
    await page.screenshot({ path: join(SHOTS_DIR, `${name}-${scheme}.png`) })
  }
  await page.emulateMedia({ colorScheme: null })
}

const sidebarWidth = async (page: Page): Promise<number> => await page.locator('.sidebar').evaluate((el) => el.getBoundingClientRect().width)
const separator = (page: Page): ReturnType<Page['locator']> => page.locator('.sidebar-resizer')
const valueNow = async (page: Page): Promise<number> => Number(await separator(page).getAttribute('aria-valuenow'))

/** Drags the separator from where it is by `dx` pixels. */
async function drag (page: Page, dx: number): Promise<void> {
  const box = await separator(page).boundingBox()
  if (box === null) throw new Error('the separator is not drawn')
  const x = box.x + box.width / 2
  const y = box.y + 200
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + dx, y, { steps: 6 })
  await page.mouse.up()
}

/** Whether the heading is inside the content column's visible part. */
const headingShown = async (page: Page, text: string): Promise<boolean> => await page.evaluate((wanted) => {
  const heading = [...document.querySelectorAll<HTMLElement>('.content .group-label')].find((el) => el.textContent === wanted)
  const frame = document.querySelector('.content')?.getBoundingClientRect()
  const at = heading?.getBoundingClientRect()
  return at !== undefined && frame !== undefined && at.top >= frame.top - 1 && at.bottom <= frame.bottom + 1
}, text)

it('opens the old addresses of the sections that became Behavior and Appearance in the section that holds their rows, at their group', async () => {
  const { app, chrome } = await launched()
  try {
    for (const [old, section, group] of [
      ['/startup', 'Behavior', 'On start-up'],
      ['/accessibility', 'Behavior', 'Accessibility'],
      ['/tabs', 'Behavior', 'Tabs and windows'],
      ['/content', 'Appearance', 'Spelling']
    ] as const) {
      const page = await openSettings(app, chrome, old)
      expect((await waitForTab(chrome, { address: `orivon://settings/${section.toLowerCase()}` })).ok, old).toBe(true)
      expect(await page.locator('.nav-item.current .nav-label').textContent(), old).toBe(section)
      await page.waitForSelector(`.content .group-label:text-is("${group}")`)
      expect(await headingShown(page, group), `${group} in view for ${old}`).toBe(true)
      await shoot(page, `settings-address${old.replace('/', '-')}`)
    }
    // A row named in the hash of an old address is still found.
    const page = await openSettings(app, chrome, '/startup#home-button')
    await page.waitForSelector('#row-home-button.flash, #row-home-button')
    expect((await waitForTab(chrome, { address: 'orivon://settings/behavior' })).ok).toBe(true)
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, TEST_TIMEOUT_MS)

it('lists Behavior with its four groups, finds each moved row from the search, and keeps the sidebar in three groups', async () => {
  const { app, chrome } = await launched()
  try {
    const page = await openSettings(app, chrome, '/behavior')
    expect(await page.locator('.nav-group').allTextContents()).toEqual(['Browsing', 'Privacy and owning', 'Advanced'])
    await shoot(page, 'settings-behavior')
    expect(await page.locator('.content .group-label').allTextContents()).toEqual(['On start-up', 'Home page', 'Accessibility', 'Tabs and windows'])
    for (const id of ['startup-mode', 'home-url', 'home-button', 'caret-browsing', 'caret-ask', 'pane-keys', 'last-tab-closed']) expect(await page.locator(`#row-${id}`).count(), id).toBe(1)
    // The sidebar's group of owned things starts at Integrations and runs in the owner's order.
    const labels = await page.locator('.nav-item .nav-label').allTextContents()
    expect(labels.slice(0, 5)).toEqual(['Appearance', 'Search', 'Default browser', 'Behavior', 'Downloads'])
    expect(labels.slice(5, 12)).toEqual(['Integrations', 'Web3sites', 'Tunnels', 'Privacy and data', 'Profiles', 'Passwords', 'Web3'])
    expect(labels).not.toContain('Page content')
    // Spelling is found in Appearance, and opens there under its own heading.
    await page.fill('input[type=search]', 'spell')
    const hit = page.locator('.hit', { hasText: 'Check spelling as I type' })
    expect(await hit.locator('.hit-section').textContent()).toBe('Appearance')
    await hit.click()
    await page.waitForSelector('#row-spellcheck')
    expect(await page.locator('.nav-item.current .nav-label').textContent()).toBe('Appearance')
    expect(await page.locator('#row-spellcheck').evaluate((row) => row.closest('.card')?.previousElementSibling?.textContent)).toBe('Spelling')
    await shoot(page, 'settings-search-spell')
    await page.fill('input[type=search]', 'caret')
    expect(await page.locator('.hit', { hasText: 'Navigate pages with a text cursor' }).locator('.hit-section').textContent()).toBe('Behavior')
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, TEST_TIMEOUT_MS)

it('drags the sidebar between 200 px and a width that leaves the content column room, moves it with the keys, resets it on a double-click and keeps it', async () => {
  const { app, chrome } = await launched()
  try {
    const page = await openSettings(app, chrome, '/behavior')
    const handle = separator(page)
    expect(await handle.getAttribute('role')).toBe('separator')
    expect(await handle.getAttribute('aria-orientation')).toBe('vertical')
    expect(await handle.getAttribute('aria-label')).toBe('Resize the sidebar')
    expect(await handle.evaluate((el) => getComputedStyle(el).cursor)).toBe('col-resize')
    expect(await handle.evaluate((el) => el.tabIndex)).toBe(0)
    expect(await sidebarWidth(page)).toBe(272)
    expect(await handle.getAttribute('aria-valuemin')).toBe('200')
    const windowWidth = await page.evaluate(() => document.querySelector('.layout')?.clientWidth ?? 0)
    const maximum = Math.min(480, windowWidth - 420)
    expect(Number(await handle.getAttribute('aria-valuemax'))).toBe(maximum)
    expect(await valueNow(page)).toBe(272)
    // The separator sits on the sidebar's right border.
    const edge = await handle.evaluate((el) => { const box = el.getBoundingClientRect(); return box.left + box.width / 2 })
    expect(Math.abs(edge - 272)).toBeLessThanOrEqual(2)

    // A drag sets the width, a drag past either end stops at the limit, and the content column follows.
    await drag(page, 100)
    expect(await waitFor(async () => await sidebarWidth(page) === 372)).toBe(true)
    expect(await valueNow(page)).toBe(372)
    await shoot(page, 'settings-sidebar-wide')
    await drag(page, -900)
    expect(await waitFor(async () => await sidebarWidth(page) === 200)).toBe(true)
    await shoot(page, 'settings-sidebar-narrowest')
    await drag(page, 900)
    expect(await waitFor(async () => await sidebarWidth(page) === maximum)).toBe(true)
    expect(await page.locator('.content').evaluate((el) => el.getBoundingClientRect().width)).toBeGreaterThanOrEqual(420)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true)

    // The keys: an arrow moves 16 px, Shift 64 px, Home goes to the minimum and End to the maximum.
    await handle.focus()
    await page.keyboard.press('Home')
    expect(await waitFor(async () => await sidebarWidth(page) === 200)).toBe(true)
    await page.keyboard.press('ArrowRight')
    expect(await waitFor(async () => await sidebarWidth(page) === 216)).toBe(true)
    await page.keyboard.press('Shift+ArrowRight')
    expect(await waitFor(async () => await sidebarWidth(page) === 280)).toBe(true)
    await page.keyboard.press('ArrowLeft')
    expect(await waitFor(async () => await sidebarWidth(page) === 264)).toBe(true)
    expect(await valueNow(page)).toBe(264)
    await page.keyboard.press('End')
    expect(await waitFor(async () => await sidebarWidth(page) === maximum)).toBe(true)
    await page.keyboard.press('Home')
    await page.keyboard.press('ArrowLeft')
    expect(await sidebarWidth(page)).toBe(200)

    // A width outlives a reload of the page.
    await page.keyboard.press('Shift+ArrowRight')
    expect(await waitFor(async () => await sidebarWidth(page) === 264)).toBe(true)
    await page.reload()
    await page.waitForSelector('.layout')
    expect(await waitFor(async () => await sidebarWidth(page) === 264)).toBe(true)
    expect(await valueNow(page)).toBe(264)

    // A double-click puts the default back, and a reload then shows it.
    const box = await separator(page).boundingBox()
    if (box === null) throw new Error('the separator is not drawn')
    await page.mouse.dblclick(box.x + box.width / 2, box.y + 200)
    expect(await waitFor(async () => await sidebarWidth(page) === 272)).toBe(true)
    await page.reload()
    await page.waitForSelector('.layout')
    expect(await sidebarWidth(page)).toBe(272)
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, TEST_TIMEOUT_MS)

it('holds a kept width to what a smaller window allows, and draws no separator in the narrow layout', async () => {
  const { app, chrome } = await launched()
  try {
    const page = await openSettings(app, chrome, '/behavior')
    await separator(page).focus()
    await page.keyboard.press('End')
    expect(await waitFor(async () => await sidebarWidth(page) === 480)).toBe(true)
    // A window 800 px wide leaves the content column 420 px at most, so the sidebar gives way; the wish is not lost.
    await resizeTo(app, 800, 800)
    expect(await waitFor(async () => await sidebarWidth(page) === Math.min(480, await page.evaluate(() => document.querySelector('.layout')?.clientWidth ?? 0) - 420))).toBe(true)
    expect(await page.locator('.content').evaluate((el) => el.getBoundingClientRect().width)).toBeGreaterThanOrEqual(420)
    expect(Number(await separator(page).getAttribute('aria-valuemax'))).toBe(await sidebarWidth(page))
    await resizeTo(app, 1280, 800)
    expect(await waitFor(async () => await sidebarWidth(page) === 480)).toBe(true)

    // Under 760 px the sections are a strip along the top: the sidebar is as wide as the page and the separator is not drawn.
    await resizeTo(app, 700, 800)
    expect(await waitFor(async () => (await page.evaluate(() => window.innerWidth)) <= 760)).toBe(true)
    expect(await separator(page).evaluate((el) => getComputedStyle(el).display)).toBe('none')
    expect(await page.locator('.sidebar').evaluate((el) => el.getBoundingClientRect().width === (el.parentElement?.clientWidth ?? 0))).toBe(true)
    expect(await page.locator('.nav-group').first().evaluate((el) => getComputedStyle(el).display)).toBe('none')
    await shoot(page, 'settings-sidebar-narrow-layout')
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, TEST_TIMEOUT_MS)
