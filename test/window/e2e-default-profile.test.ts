// What a new profile starts with: the bookmarks the build ships, with icons, the Extensions button shown, and the featured apps on the new tab
// (both lists are the build's, read from it); and that none of it comes back once the person
// removed it; and that the app a profile was given is first in its dock until the person takes it out. Set ORIVON_UI_SHOTS_DIR to also write a screenshot of the window. Every other spec runs with ORIVON_DEFAULT_PROFILE=off (test/support/launch-electron.mjs).
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors, closeElectron, launchElectron, mainOutput, profileDirOf } from '../support/launch-electron.mjs'
import { evaluateRetrying, findChrome, HERMETIC_RESOLVER, waitFor } from '../support/smoke-helpers.mjs'
import { DEFAULT_BOOKMARKS } from '../../src/main/default-profile/default-profile.js'
import { readRegistry } from '../../src/main/extensions/registry-runner.js'
import { serializeRegistry } from '../../src/main/extensions/registry.js'
import { appsByKey, firstDock, shortName, type FeaturedEntry } from '../../src/renderer/newtab/featured-model.js'

const TEST_TIMEOUT_MS = 240_000
/** The bar the build ships, as the titles a profile shows. */
const BAR = DEFAULT_BOOKMARKS.map((bookmark) => bookmark.title)
const FEATURED = JSON.parse(readFileSync('src/renderer/newtab/featured/featured.json', 'utf8')) as FeaturedEntry[]
const NAMES = appsByKey(FEATURED, { newcomerPin: null, newcomerName: null })
/** The dock the build ships, as the names it shows; `given` is the app a profile was given first. */
const dockNames = (given: string | null): string[] => firstDock(FEATURED, { newcomerPin: given }).map((id) => shortName(NAMES.get(id)?.name ?? id))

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

it('starts a new profile with the bookmarks, the Extensions button and the featured apps', async () => {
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
    const startup = JSON.parse(startupLine() as string) as { firstRun: boolean, marks: Record<string, number> }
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
    const names = await dashboard.locator('#dock [data-key] .app-name').allInnerTexts()
    expect(names.length).toBeGreaterThanOrEqual(5)
    expect(names).toEqual(dockNames(null).slice(0, names.length))
    expect(await dashboard.locator('.home-cell').count()).toBe(0)
    // Every featured app is in All apps, once in its category, with an icon that draws.
    const all = dashboard.locator('.apps-screen .app-tile')
    expect(new Set(await all.evaluateAll((tiles) => tiles.map((tile) => (tile as HTMLElement).dataset['app'])))).toEqual(new Set(FEATURED.map((entry) => entry.id)))
    expect(await waitFor(async () => (await all.evaluateAll((tiles) => tiles.map((tile) => {
      const image = tile.querySelector('img')
      return image !== null && image.complete && image.naturalWidth > 0
    }))).every(Boolean))).toBe(true)
    const shots = process.env['ORIVON_UI_SHOTS_DIR']
    if (shots !== undefined) {
      mkdirSync(shots, { recursive: true })
      await chrome.screenshot({ path: join(shots, 'default-profile-chrome.png') })
      await dashboard.screenshot({ path: join(shots, 'default-profile-dashboard.png') })
    }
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

const dockShown = async (dashboard: Page): Promise<string[]> => await dashboard.locator('#dock [data-key] .app-name').allInnerTexts()

it('shows the app a profile was given first in its dock, until the person takes it out', async () => {
  const first = await launchElectron({ appPath: '.', args: [HERMETIC_RESOLVER], sandbox: true })
  const dir = profileDirOf(first) as string
  await closeElectron(first, { keepProfile: true })
  const file = join(dir, 'new-tab.json')
  const given = FEATURED.find((entry) => entry.dock === undefined) as FeaturedEntry

  // A file written before the new tab had a dock: the app it was given and the app it hid both hold.
  const hidden = FEATURED.find((entry) => entry.dock !== undefined) as FeaturedEntry
  await writeFile(file, JSON.stringify({ version: 1, newcomerPin: given.id, given: true, unpinned: [], hidden: [hidden.id] }))
  const second = await launchElectron({ appPath: '.', args: [HERMETIC_RESOLVER], sandbox: true, reuseProfile: dir })
  try {
    expect(await waitFor(() => dashboardOf(second) !== undefined)).toBe(true)
    const dashboard = dashboardOf(second) as Page
    const expected = dockNames(given.id).filter((name) => name !== shortName(hidden.name))
    expect(await waitFor(async () => (await dockShown(dashboard))[0] === shortName(given.name))).toBe(true)
    const shown = await dockShown(dashboard)
    expect(shown).toEqual(expected.slice(0, shown.length))
    expect(await dashboard.locator(`[data-app="${hidden.id}"]`).count()).toBe(0)

    await dashboard.locator(`#dock [data-app="${given.id}"]`).click({ button: 'right' })
    await dashboard.locator('#app-menu [data-choice="remove"]').click()
    expect(await waitFor(async () => (await dockShown(dashboard))[0] === expected[1])).toBe(true)
  } finally {
    await closeElectron(second, { keepProfile: true })
  }
  expect(JSON.parse(await readFile(file, 'utf8'))).toMatchObject({ version: 1, given: true, hidden: [hidden.id] })

  // An app outside the shipped set gets a tile with a letter for its icon, first in the dock, with the name it was given.
  await writeFile(file, JSON.stringify({ version: 1, newcomerPin: 'newapp', newcomerName: 'New app', given: true, hidden: [] }))
  const third = await launchElectron({ appPath: '.', args: [HERMETIC_RESOLVER], sandbox: true, reuseProfile: dir })
  try {
    expect(await waitFor(() => dashboardOf(third) !== undefined)).toBe(true)
    const dashboard = dashboardOf(third) as Page
    expect(await waitFor(async () => (await dockShown(dashboard))[0] === 'New app')).toBe(true)
    expect(await dashboard.locator('#dock .app-letter').first().innerText()).toBe('N')
  } finally {
    await closeElectron(third)
  }
}, TEST_TIMEOUT_MS)
