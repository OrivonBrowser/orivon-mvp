// A package tagged for an app (src/main/flavour/), driven by its `--orivon-flavour=<id>` switch: the first run of a new
// default profile opens the app after the welcome screen and puts it first in the new tab's dock, once; a missing, malformed or
// unknown tag, and a profile that has run before, give the plain first run.
import { existsSync, readFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { parseFlavours } from '../../src/main/flavour/flavours.js'
import { appsByKey, firstDock, shortName, type FeaturedEntry } from '../../src/renderer/newtab/featured-model.js'
import { afterAll, expect, it } from 'vitest'
import { closeElectronApp } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors, closeElectron, launchElectron, profileDirOf } from '../support/launch-electron.mjs'
import { ABSENCE_SETTLE_MS, activeTabInfo, findChrome, HERMETIC_RESOLVER, tabIds, waitFor } from '../support/smoke-helpers.mjs'

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

const TEST_TIMEOUT_MS = 90_000

function launch (flags: string[], intro: 'off' | 'once', reuseProfile?: string, env: Record<string, string> = {}): Promise<ElectronApplication> {
  return launchElectron({
    appPath: '.',
    args: [HERMETIC_RESOLVER, ...flags],
    env: { ORIVON_INTRO: intro, ORIVON_DEFAULT_PROFILE: 'on', ...env },
    // The welcome screen covers the chrome view, which draws nothing while it does.
    chrome: intro === 'off',
    ...(reuseProfile === undefined ? {} : { reuseProfile })
  })
}

const introPage = (app: ElectronApplication): Page | undefined => app.windows().find((w) => w.url().includes('/intro/index.html'))
const dashboardPage = (app: ElectronApplication): Page | undefined => app.windows().find((w) => w.url().endsWith('/newtab/index.html'))
const flavourFile = (dir: string): string => join(dir, 'flavour.json')
/** The path of an AppImage whose name ends with the tag. */
const appImageTagged = (id: string): string => `/home/someone/Downloads/Orivon-0.0.9-x86_64.${id}.AppImage`
/** The variables the AppImage of the browser itself sets. APPDIR is the mount that holds its executable; here that is the folder of the Electron under test. */
const ownAppImage = (id: string): Record<string, string> => ({ APPIMAGE: appImageTagged(id), APPDIR: dirname(createRequire(import.meta.url)('electron') as string) })

async function chromeOf (app: ElectronApplication): Promise<Page> {
  expect(await waitFor(() => { try { findChrome(app); return true } catch { return false } })).toBe(true)
  return findChrome(app)
}

/** The names in the dock as the dashboard shows them, once it has been drawn: the first of them, as many as the window has room for. */
async function dockOf (app: ElectronApplication): Promise<string[]> {
  expect(await waitFor(() => dashboardPage(app) !== undefined)).toBe(true)
  const dashboard = dashboardPage(app) as Page
  expect(await waitFor(async () => (await dashboard.locator('#dock [data-key]').count()) >= 5)).toBe(true)
  return await dashboard.locator('#dock [data-key] .app-name').allInnerTexts()
}

const FEATURED = JSON.parse(readFileSync('src/renderer/newtab/featured/featured.json', 'utf8')) as FeaturedEntry[]
const NAMES = appsByKey(FEATURED, { newcomerPin: null, newcomerName: null })
/** The dock the build ships, with the app at `address` first when one is given. */
const dockWith = (address: string | null): string[] => firstDock(FEATURED, { newcomerPin: address }).map((id) => shortName(NAMES.get(id)?.name ?? id))
async function expectDock (app: ElectronApplication, address: string | null): Promise<void> {
  const shown = await dockOf(app)
  expect(shown).toEqual(dockWith(address).slice(0, shown.length))
}

// The tags and the apps they open are the allowlist the build holds (resources/flavours.json), so the cases below are picked from it: a tag whose app the
// dock holds further on (the tag moves it to the front), one whose app it lacks (the tag adds it at the front), and a shipped app no tag names. A case
// with no such tag fails here, so a changed allowlist cannot leave a case empty. An app outside the shipped set is in e2e-default-profile.test.ts.
const FLAVOURS = parseFlavours(JSON.parse(readFileSync('resources/flavours.json', 'utf8')) as unknown)
const shippedOf = (app: string): FeaturedEntry | undefined => FEATURED.find((candidate) => new URL(candidate.url).host === app)
const IN_DOCK = FLAVOURS.find((flavour) => (shippedOf(flavour.app)?.dock ?? 0) > Math.min(...FEATURED.map((entry) => entry.dock ?? Infinity)))
const NOT_IN_DOCK = FLAVOURS.find((flavour) => { const entry = shippedOf(flavour.app); return entry !== undefined && entry.dock === undefined })
const UNTAGGED = FEATURED.find((entry) => !FLAVOURS.some((flavour) => flavour.app === new URL(entry.url).host))
if (IN_DOCK === undefined || NOT_IN_DOCK === undefined || UNTAGGED === undefined) throw new Error('the flavour allowlist must hold a tag for an app of the shipped dock, one for a featured app that is not in it, and the featured apps one no tag names')

it('opens the tagged app after the welcome screen, puts it first in the dock, and stores the id once', async () => {
  const app = await launch([`--orivon-flavour=${NOT_IN_DOCK.id}`], 'once')
  try {
    expect(await waitFor(() => introPage(app) !== undefined)).toBe(true)
    const dir = profileDirOf(app) as string
    expect(await waitFor(() => existsSync(flavourFile(dir)))).toBe(true)
    expect(JSON.parse(await readFile(flavourFile(dir), 'utf8'))).toMatchObject({ id: NOT_IN_DOCK.id })

    // Nothing opened behind the welcome screen: the app waits for the click that leaves it.
    await new Promise((resolve) => setTimeout(resolve, ABSENCE_SETTLE_MS))
    expect(introPage(app)).toBeDefined()
    expect(dashboardPage(app)).toBeDefined()
    await (introPage(app) as Page).locator('#enter').click()
    expect(await waitFor(() => introPage(app) === undefined)).toBe(true)

    const chrome = await chromeOf(app)
    expect(await waitFor(async () => (await activeTabInfo(chrome)).address?.includes(NOT_IN_DOCK.app) === true)).toBe(true)
    expect((await tabIds(chrome)).length).toBe(2)

    await expectDock(app, `ipfs://${NOT_IN_DOCK.app}`)
  } finally {
    await closeElectronApp(app)
  }
}, TEST_TIMEOUT_MS)

it('opens the tagged app at once when the launch has no welcome screen, and brings an app of the dock to its front', async () => {
  const app = await launch([`--orivon-flavour=${IN_DOCK.id}`], 'off')
  try {
    const chrome = await chromeOf(app)
    expect(await waitFor(async () => (await activeTabInfo(chrome)).address?.includes(IN_DOCK.app) === true)).toBe(true)
    await expectDock(app, `ipfs://${IN_DOCK.app}`)
  } finally {
    await closeElectronApp(app)
  }
}, TEST_TIMEOUT_MS)

it('reads the tag from the name of the AppImage the browser was started from, and the switch wins over it', async () => {
  const app = await launch([], 'off', undefined, ownAppImage(NOT_IN_DOCK.id))
  try {
    const chrome = await chromeOf(app)
    expect(await waitFor(async () => (await activeTabInfo(chrome)).address?.includes(NOT_IN_DOCK.app) === true)).toBe(true)
    await expectDock(app, `ipfs://${NOT_IN_DOCK.app}`)
  } finally {
    await closeElectronApp(app)
  }
  const other = await launch([`--orivon-flavour=${IN_DOCK.id}`], 'off', undefined, ownAppImage(NOT_IN_DOCK.id))
  try {
    const chrome = await chromeOf(other)
    expect(await waitFor(async () => (await activeTabInfo(chrome)).address?.includes(IN_DOCK.app) === true)).toBe(true)
    await expectDock(other, `ipfs://${IN_DOCK.app}`)
  } finally {
    await closeElectronApp(other)
  }
}, TEST_TIMEOUT_MS)

for (const [kind, flags] of [['no tag', []], ['a malformed tag', ['--orivon-flavour=Not_A_Tag']], ['an empty tag', ['--orivon-flavour=']], ['an unknown tag', ['--orivon-flavour=nosuchapp']], ['an address as the tag', ['--orivon-flavour=https://evil.example']], ['an app that is not on the list', [`--orivon-flavour=${UNTAGGED.id}`]], ['two tags', [`--orivon-flavour=${NOT_IN_DOCK.id}`, `--orivon-flavour=${IN_DOCK.id}`]]] as const) {
  it(`${kind} gives the plain first run`, async () => {
    const app = await launch([...flags], 'off')
    try {
      const dir = profileDirOf(app) as string
      const chrome = await chromeOf(app)
      await expectDock(app, null)
      await new Promise((resolve) => setTimeout(resolve, ABSENCE_SETTLE_MS))
      expect((await tabIds(chrome)).length).toBe(1)
      expect((await activeTabInfo(chrome)).address ?? '').not.toContain('orivonstack.eth')
      expect(existsSync(flavourFile(dir))).toBe(false)
    } finally {
      await closeElectronApp(app)
    }
  }, TEST_TIMEOUT_MS)
}

it('takes no tag from the AppImage variables of another program', async () => {
  const app = await launch([], 'off', undefined, { APPIMAGE: appImageTagged(NOT_IN_DOCK.id), APPDIR: '/tmp/.mount_Editor' })
  try {
    const chrome = await chromeOf(app)
    await expectDock(app, null)
    await new Promise((resolve) => setTimeout(resolve, ABSENCE_SETTLE_MS))
    expect((await tabIds(chrome)).length).toBe(1)
    expect(existsSync(flavourFile(profileDirOf(app) as string))).toBe(false)
  } finally {
    await closeElectronApp(app)
  }
}, TEST_TIMEOUT_MS)

it('changes nothing on a profile that has run before', async () => {
  const first = await launch([], 'off')
  const dir = profileDirOf(first) as string
  await closeElectron(first, { keepProfile: true })
  expect(existsSync(join(dir, 'history.db'))).toBe(true)

  const second = await launch([`--orivon-flavour=${NOT_IN_DOCK.id}`], 'off', dir)
  try {
    const chrome = await chromeOf(second)
    await expectDock(second, null)
    await new Promise((resolve) => setTimeout(resolve, ABSENCE_SETTLE_MS))
    expect((await tabIds(chrome)).length).toBe(1)
    expect(existsSync(flavourFile(dir))).toBe(false)
  } finally {
    await closeElectron(second)
  }
}, TEST_TIMEOUT_MS)
