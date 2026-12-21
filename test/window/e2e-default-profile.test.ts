// What a new profile starts with: the bookmarks the build ships, with icons, the Extensions button shown, and "Orivon Featured" on the new tab
// (both lists are the build's, read from it); and that none of it comes back once the person
// removed it; and that a Featured tile can be hidden and brought back, and that the app a profile was given first shows first until
// the person removes it. Set ORIVON_UI_SHOTS_DIR to also write a screenshot of the window. Every other spec runs with ORIVON_DEFAULT_PROFILE=off (test/support/launch-electron.mjs).
import { existsSync, mkdirSync } from 'node:fs'
import { readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ElectronApplication, Locator, Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors, closeElectron, launchElectron, mainOutput, profileDirOf } from '../support/launch-electron.mjs'
import { evaluateRetrying, findChrome, HERMETIC_RESOLVER, waitFor } from '../support/smoke-helpers.mjs'
import { DEFAULT_BOOKMARKS } from '../../src/main/default-profile/default-profile.js'
import { readRegistry } from '../../src/main/extensions/registry-runner.js'
import { serializeRegistry } from '../../src/main/extensions/registry.js'
import { FEATURED_APPS } from '../../src/packages/featured-apps.js'

const TEST_TIMEOUT_MS = 240_000
/** The bar and the Featured row the build ships, as the titles and the addresses a profile shows. */
const BAR = DEFAULT_BOOKMARKS.map((bookmark) => bookmark.title)
const FEATURED = FEATURED_APPS.map((app) => [app.name, `ipfs://${app.host}`])
/** The Featured tile a person hides, the one a profile is given first, and the one that takes the hidden tile's place. */
const HIDDEN = FEATURED_APPS[2] as typeof FEATURED_APPS[number]
const GIVEN = FEATURED_APPS[4] as typeof FEATURED_APPS[number]
const NEXT = FEATURED_APPS[3] as typeof FEATURED_APPS[number]
const namesWithout = (...left: Array<typeof FEATURED_APPS[number]>): string[] => FEATURED_APPS.filter((app) => !left.includes(app)).map((app) => app.name)

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

async function launched (reuseProfile?: string): Promise<{ app: ElectronApplication, chrome: Page }> {
  const app = await launchElectron({
    appPath: '.',
    args: [HERMETIC_RESOLVER],
    env: { ORIVON_DEFAULT_PROFILE: 'on' },
    sandbox: true,
    ...(reuseProfile === undefined ? {} : { reuseProfile })
  })
  expect(await waitFor(() => { try { findChrome(app); return true } catch { return false } })).toBe(true)
  return { app, chrome: findChrome(app) }
}

const barItems = async (chrome: Page): Promise<Array<{ title: string, image: string | null }>> => await evaluateRetrying(chrome, () =>
  Array.from(document.querySelectorAll<HTMLElement>('#bookmarks-list .bmitem')).filter((el) => !el.hidden).map((el) => ({
    title: el.getAttribute('aria-label') ?? '',
    image: el.querySelector('img')?.getAttribute('src')?.slice(0, 22) ?? null
  })))

const dashboardOf = (app: ElectronApplication): Page | undefined => app.windows().find((w) => w.url().includes('/newtab/'))

it('starts a new profile with the bookmarks, the Extensions button and Orivon Featured', async () => {
  const { app, chrome } = await launched()
  const dir = profileDirOf(app) as string
  try {
    expect(await waitFor(async () => (await barItems(chrome)).length === BAR.length)).toBe(true)
    const items = await barItems(chrome)
    expect(items.map((item) => item.title)).toEqual(BAR)
    for (const item of items) expect(item.image, item.title).toBe('data:image/png;base64,')
    // The defaults are written in the form the store keeps (`https://vitalik.eth/`), so the bar is written whether or not a package has been added yet.
    const written = async (): Promise<Array<string | undefined>> => {
      try {
        return (JSON.parse(await readFile(join(dir, 'bookmarks.json'), 'utf8')) as { roots: { bar: Array<{ url?: string }> } }).roots.bar.map((node) => node.url)
      } catch {
        return []
      }
    }
    const KEPT = DEFAULT_BOOKMARKS.map((bookmark) => new URL(bookmark.url).href)
    expect(await waitFor(async () => (await written()).length === KEPT.length)).toBe(true)
    expect(await written()).toEqual(KEPT)

    // The start-up line says it was the first start of a profile and times the adding of the packages the build carries.
    const startupLine = (): string | undefined => /^\[orivon\]\[startup\] (\{.*\})$/m.exec(mainOutput(app))?.[1]
    expect(await waitFor(() => startupLine() !== undefined)).toBe(true)
    const startup = JSON.parse(startupLine() as string) as { firstRun: boolean, marks: Record<string, number | null> }
    expect(startup.firstRun).toBe(true)
    expect(Number.isInteger(startup.marks['packetsStart']) && Number.isInteger(startup.marks['packetsAdded'])).toBe(true)
    // The window waits for none of the packages; web pages wait for them.
    expect(startup.marks['windowShown']).toBeLessThanOrEqual(startup.marks['packetsStart'] as number)
    expect(startup.marks['packetsAdded']).toBeLessThanOrEqual(startup.marks['webContentReady'] as number)

    expect(await evaluateRetrying(chrome, () => {
      const button = document.getElementById('extensions-menu-btn')
      return button !== null && !button.hidden && button.getBoundingClientRect().width > 0
    })).toBe(true)

    expect(await waitFor(() => dashboardOf(app) !== undefined)).toBe(true)
    const dashboard = dashboardOf(app) as Page
    expect(await dashboard.locator('#featured-section .tile-section-title').innerText()).toMatch(/Orivon Featured/i)
    const tiles = dashboard.locator('#featured-grid .tile')
    expect(await tiles.count()).toBe(FEATURED.length)
    expect(await dashboard.locator('#featured-grid .tile-label').allInnerTexts()).toEqual(FEATURED.map(([title]) => title))
    expect(await tiles.evaluateAll((all) => all.map((tile) => tile.getAttribute('title')))).toEqual(FEATURED.map(([, url]) => url))
    expect(await waitFor(async () => (await tiles.evaluateAll((all) => all.map((tile) => {
      const image = tile.querySelector('img')
      return image !== null && image.complete && image.naturalWidth > 0
    }))).every(Boolean))).toBe(true)
    const shots = process.env['ORIVON_UI_SHOTS_DIR']
    if (shots !== undefined) {
      mkdirSync(shots, { recursive: true })
      await chrome.screenshot({ path: join(shots, 'default-profile-chrome.png') })
      await dashboard.screenshot({ path: join(shots, 'default-profile-dashboard.png') })
    }
    expect(await dashboard.locator('#bookmarks-section .tile-section-title').innerText()).toMatch(/Bookmarks/i)
    expect(await waitFor(async () => (await dashboard.locator('#bookmarks-grid .tile-label').allInnerTexts()).join() === BAR.join())).toBe(true)
  } finally {
    await closeElectron(app, { keepProfile: true })
  }

  // A person removed a bookmark and every extension: the next start puts none of them back.
  const bookmarksFile = join(dir, 'bookmarks.json')
  const stored = JSON.parse(await readFile(bookmarksFile, 'utf8')) as { roots: { bar: unknown[] } }
  stored.roots.bar.shift()
  await writeFile(bookmarksFile, JSON.stringify(stored))
  await writeFile(join(dir, 'extensions', 'registry.json'), serializeRegistry([]))
  const second = await launched(dir)
  try {
    expect(await waitFor(async () => (await barItems(second.chrome)).length === BAR.length - 1)).toBe(true)
    expect((await barItems(second.chrome)).map((item) => item.title)).toEqual(BAR.slice(1))
    expect(readRegistry(dir)).toEqual([])
  } finally {
    await closeElectron(second.app, { keepProfile: true })
  }

  // A profile the browser already ran on, with no bookmarks and no extensions, is not new: history.db is what it left.
  await rm(bookmarksFile)
  await rm(join(dir, 'extensions', 'registry.json'))
  expect(existsSync(join(dir, 'history.db'))).toBe(true)
  const third = await launched(dir)
  try {
    expect(await waitFor(() => dashboardOf(third.app) !== undefined)).toBe(true)
    expect(await barItems(third.chrome)).toEqual([])
    expect(existsSync(join(dir, 'bookmarks.json'))).toBe(false)
    expect(existsSync(join(dir, 'extensions', 'registry.json'))).toBe(false)
  } finally {
    await closeElectron(third.app)
  }
}, TEST_TIMEOUT_MS)

const featuredNames = async (dashboard: Page): Promise<string[]> => await dashboard.locator('#featured-grid .tile-label').allInnerTexts()
/** A tile's control, by its accessible name: a control is hidden until its tile is hovered or holds the keyboard, so a role query cannot see it. */
const control = (dashboard: Page, name: string): Locator => dashboard.locator(`#featured-grid button[aria-label="${name}"]`)
/** Hovers the tile the control belongs to, which shows it, and presses it. */
async function pressControl (dashboard: Page, name: string): Promise<void> {
  await control(dashboard, name).locator('xpath=ancestor::*[contains(@class, "tile-wrap")]').hover()
  await control(dashboard, name).click()
}

it('hides a Featured tile and brings it back, and shows the app a profile was given first until it is removed', async () => {
  const first = await launchElectron({ appPath: '.', args: [HERMETIC_RESOLVER], sandbox: true })
  const dir = profileDirOf(first) as string
  try {
    expect(await waitFor(() => dashboardOf(first) !== undefined)).toBe(true)
    const dashboard = dashboardOf(first) as Page
    expect(await waitFor(async () => (await featuredNames(dashboard)).length === FEATURED.length)).toBe(true)
    expect(await dashboard.locator('#featured-show-hidden').isHidden()).toBe(true)

    // The controls are on the keyboard's path: a tile that is not hovered or focused shows none, and once the tile has the
    // keyboard the next Tab reaches them.
    // The pointer rests where the display put it, which can be over a tile: park it in a corner so that none is hovered.
    await dashboard.mouse.move(2, 2)
    const hideHidden = control(dashboard, `Hide ${HIDDEN.name}`)
    const controlsShown = async (): Promise<string> => await hideHidden.evaluate((el) => getComputedStyle(el.parentElement as HTMLElement).visibility)
    expect(await controlsShown()).toBe('hidden')
    await dashboard.locator(`.tile[data-id="${HIDDEN.id}"]`).focus()
    expect(await controlsShown()).toBe('visible')
    await dashboard.keyboard.press('Tab')
    expect(await dashboard.evaluate(() => document.activeElement?.getAttribute('aria-label'))).toBe(`Hide ${HIDDEN.name}`)
    await dashboard.keyboard.press('Enter')
    expect(await waitFor(async () => (await featuredNames(dashboard)).join() === namesWithout(HIDDEN).join())).toBe(true)
    expect(await dashboard.locator('#featured-show-hidden').innerText()).toBe('Show hidden (1)')
    // The keyboard stays in the row, on the tile that took the place.
    expect(await dashboard.evaluate(() => document.activeElement?.closest('.tile')?.querySelector('.tile-label')?.textContent ?? null)).toBe(NEXT.name)
  } finally {
    await closeElectron(first, { keepProfile: true })
  }

  // Given at first run by a later change; here the file says so. The pin shows first, and the hidden tile stays hidden.
  const file = join(dir, 'new-tab.json')
  expect(JSON.parse(await readFile(file, 'utf8'))).toMatchObject({ version: 1, hidden: [HIDDEN.id], newcomerPin: null, given: false })
  await writeFile(file, JSON.stringify({ version: 1, newcomerPin: GIVEN.id, given: true, unpinned: [], hidden: [HIDDEN.id] }))
  const second = await launchElectron({ appPath: '.', args: [HERMETIC_RESOLVER], sandbox: true, reuseProfile: dir })
  try {
    expect(await waitFor(() => dashboardOf(second) !== undefined)).toBe(true)
    const dashboard = dashboardOf(second) as Page
    expect(await waitFor(async () => (await featuredNames(dashboard)).length === FEATURED.length - 1)).toBe(true)
    expect(await featuredNames(dashboard)).toEqual([GIVEN.name, ...namesWithout(HIDDEN, GIVEN)])

    await pressControl(dashboard, `Unpin ${GIVEN.name}`)
    expect(await waitFor(async () => (await featuredNames(dashboard)).join() === namesWithout(HIDDEN).join())).toBe(true)
    await dashboard.locator('#featured-show-hidden').click()
    expect(await waitFor(async () => (await featuredNames(dashboard)).join() === FEATURED.map(([title]) => title).join())).toBe(true)
    expect(await dashboard.locator('#featured-show-hidden').isHidden()).toBe(true)
  } finally {
    await closeElectron(second, { keepProfile: true })
  }

  // Removed for good: the file keeps that a pin was given, and the next start shows the plain row.
  expect(JSON.parse(await readFile(file, 'utf8'))).toMatchObject({ newcomerPin: null, given: true, unpinned: [GIVEN.id], hidden: [] })
  const third = await launchElectron({ appPath: '.', args: [HERMETIC_RESOLVER], sandbox: true, reuseProfile: dir })
  try {
    expect(await waitFor(() => dashboardOf(third) !== undefined)).toBe(true)
    const dashboard = dashboardOf(third) as Page
    expect(await waitFor(async () => (await featuredNames(dashboard)).length === FEATURED.length)).toBe(true)
    expect(await featuredNames(dashboard)).toEqual(FEATURED.map(([title]) => title))
  } finally {
    await closeElectron(third, { keepProfile: true })
  }

  // An app outside the shipped set gets a tile with a letter for its icon, first in the row; hiding it removes it for good.
  await writeFile(file, JSON.stringify({ version: 1, newcomerPin: 'newapp', given: true, unpinned: [], hidden: [] }))
  const fourth = await launchElectron({ appPath: '.', args: [HERMETIC_RESOLVER], sandbox: true, reuseProfile: dir })
  try {
    expect(await waitFor(() => dashboardOf(fourth) !== undefined)).toBe(true)
    const dashboard = dashboardOf(fourth) as Page
    expect(await waitFor(async () => (await featuredNames(dashboard)).length === FEATURED.length + 1)).toBe(true)
    expect(await featuredNames(dashboard)).toEqual(['newapp', ...FEATURED.map(([title]) => title)])
    expect(await dashboard.locator('#featured-grid .tile').first().getAttribute('title')).toBe('ipfs://newapp.orivonstack.eth')
    expect(await dashboard.locator('#featured-grid .tile-letter').first().innerText()).toBe('N')
    const shots = process.env['ORIVON_UI_SHOTS_DIR']
    if (shots !== undefined) {
      mkdirSync(shots, { recursive: true })
      await control(dashboard, `Hide ${NEXT.name}`).evaluate((el) => { el.parentElement?.style.setProperty('visibility', 'visible') })
      await dashboard.screenshot({ path: join(shots, 'featured-pinned-outsider.png') })
    }
    await pressControl(dashboard, 'Hide newapp')
    expect(await waitFor(async () => (await featuredNames(dashboard)).join() === FEATURED.map(([title]) => title).join())).toBe(true)
    // Nothing to bring back: the pin is gone, not hidden.
    expect(await dashboard.locator('#featured-show-hidden').isHidden()).toBe(true)
  } finally {
    await closeElectron(fourth)
  }
}, TEST_TIMEOUT_MS)
