// A package tagged for an app (src/main/flavour/), driven by its `--orivon-flavour=<id>` switch: the first run of a new
// default profile opens the app after the welcome screen and pins it first in Featured, once; a missing, malformed or
// unknown tag, and a profile that has run before, give the plain first run.
import { existsSync, readFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { parseFlavours } from '../../src/main/flavour/flavours.js'
import { FEATURED_APPS } from '../../src/packages/featured-apps.js'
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

/** The Featured row as the dashboard shows it, once it has been drawn. */
async function featuredOf (app: ElectronApplication): Promise<Array<{ name: string, url: string | null }>> {
  expect(await waitFor(() => dashboardPage(app) !== undefined)).toBe(true)
  const dashboard = dashboardPage(app) as Page
  expect(await waitFor(async () => (await dashboard.locator('#featured-grid .tile').count()) >= 5)).toBe(true)
  return await dashboard.locator('#featured-grid .tile').evaluateAll((tiles) => tiles.map((tile) => ({ name: tile.querySelector('.tile-label')?.textContent ?? '', url: tile.getAttribute('title') })))
}

/** The Featured row of a plain first run: the apps the build ships, in its order. */
const PLAIN = FEATURED_APPS.map((app) => app.name)

// The tags and the apps they open are the allowlist the build holds (resources/flavours.json), so the cases below are picked from it: a tag whose app the
// shipped Featured set lacks (the pin carries the allowlist's name and address), one whose app it holds (the pin moves that tile to the front), a second
// tag of the first kind, and a shipped app no tag names. A case with no such tag fails here, so a changed allowlist cannot leave a case empty.
const FLAVOURS = parseFlavours(JSON.parse(readFileSync('resources/flavours.json', 'utf8')) as unknown)
const shippedOf = (app: string): (typeof FEATURED_APPS)[number] | undefined => FEATURED_APPS.find((candidate) => candidate.host === app)
const OUTSIDE = FLAVOURS.find((flavour) => shippedOf(flavour.app) === undefined)
const SECOND_OUTSIDE = FLAVOURS.find((flavour) => flavour !== OUTSIDE && shippedOf(flavour.app) === undefined)
const INSIDE = FLAVOURS.find((flavour) => shippedOf(flavour.app) !== undefined)
const UNTAGGED = FEATURED_APPS.find((app) => !FLAVOURS.some((flavour) => flavour.app === app.host))
if (OUTSIDE === undefined || SECOND_OUTSIDE === undefined || INSIDE === undefined || UNTAGGED === undefined) throw new Error('the flavour allowlist must hold two tags for apps the shipped Featured set lacks and one for an app it holds, and the set an app no tag names')
const INSIDE_NAME = (shippedOf(INSIDE.app) as (typeof FEATURED_APPS)[number]).name
/** The row a pin of the shipped app `name` leaves: that tile first, the rest in their order. */
const pinned = (name: string): string[] => [name, ...PLAIN.filter((each) => each !== name)]

it('opens the tagged app after the welcome screen, pins it first, and stores the id once', async () => {
  const app = await launch([`--orivon-flavour=${OUTSIDE.id}`], 'once')
  try {
    expect(await waitFor(() => introPage(app) !== undefined)).toBe(true)
    const dir = profileDirOf(app) as string
    expect(await waitFor(() => existsSync(flavourFile(dir)))).toBe(true)
    expect(JSON.parse(await readFile(flavourFile(dir), 'utf8'))).toMatchObject({ id: OUTSIDE.id })

    // Nothing opened behind the welcome screen: the app waits for the click that leaves it.
    await new Promise((resolve) => setTimeout(resolve, ABSENCE_SETTLE_MS))
    expect(introPage(app)).toBeDefined()
    expect(dashboardPage(app)).toBeDefined()
    await (introPage(app) as Page).locator('#enter').click()
    expect(await waitFor(() => introPage(app) === undefined)).toBe(true)

    const chrome = await chromeOf(app)
    expect(await waitFor(async () => (await activeTabInfo(chrome)).address?.includes(OUTSIDE.app) === true)).toBe(true)
    expect((await tabIds(chrome)).length).toBe(2)

    const row = await featuredOf(app)
    expect(row.map((tile) => tile.name)).toEqual([OUTSIDE.name, ...PLAIN])
    expect(row[0]?.url).toBe(`ipfs://${OUTSIDE.app}`)
  } finally {
    await closeElectronApp(app)
  }
}, TEST_TIMEOUT_MS)

it('opens the tagged app at once when the launch has no welcome screen, and pins an app of the shipped set where it is', async () => {
  const app = await launch([`--orivon-flavour=${INSIDE.id}`], 'off')
  try {
    const chrome = await chromeOf(app)
    expect(await waitFor(async () => (await activeTabInfo(chrome)).address?.includes(INSIDE.app) === true)).toBe(true)
    expect((await featuredOf(app)).map((tile) => tile.name)).toEqual(pinned(INSIDE_NAME))
  } finally {
    await closeElectronApp(app)
  }
}, TEST_TIMEOUT_MS)

it('reads the tag from the name of the AppImage the browser was started from, and the switch wins over it', async () => {
  const app = await launch([], 'off', undefined, ownAppImage(OUTSIDE.id))
  try {
    const chrome = await chromeOf(app)
    expect(await waitFor(async () => (await activeTabInfo(chrome)).address?.includes(OUTSIDE.app) === true)).toBe(true)
    expect((await featuredOf(app)).map((tile) => tile.name)[0]).toBe(OUTSIDE.name)
  } finally {
    await closeElectronApp(app)
  }
  const other = await launch([`--orivon-flavour=${INSIDE.id}`], 'off', undefined, ownAppImage(OUTSIDE.id))
  try {
    const chrome = await chromeOf(other)
    expect(await waitFor(async () => (await activeTabInfo(chrome)).address?.includes(INSIDE.app) === true)).toBe(true)
    expect((await featuredOf(other)).map((tile) => tile.name)).toEqual(pinned(INSIDE_NAME))
  } finally {
    await closeElectronApp(other)
  }
}, TEST_TIMEOUT_MS)

for (const [kind, flags] of [['no tag', []], ['a malformed tag', ['--orivon-flavour=Not_A_Tag']], ['an empty tag', ['--orivon-flavour=']], ['an unknown tag', ['--orivon-flavour=nosuchapp']], ['an address as the tag', ['--orivon-flavour=https://evil.example']], ['an app that is not on the list', [`--orivon-flavour=${UNTAGGED.id}`]], ['two tags', [`--orivon-flavour=${OUTSIDE.id}`, `--orivon-flavour=${SECOND_OUTSIDE.id}`]]] as const) {
  it(`${kind} gives the plain first run`, async () => {
    const app = await launch([...flags], 'off')
    try {
      const dir = profileDirOf(app) as string
      const chrome = await chromeOf(app)
      expect(await featuredOf(app).then((row) => row.map((tile) => tile.name))).toEqual(PLAIN)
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
  const app = await launch([], 'off', undefined, { APPIMAGE: appImageTagged(OUTSIDE.id), APPDIR: '/tmp/.mount_Editor' })
  try {
    const chrome = await chromeOf(app)
    expect(await featuredOf(app).then((row) => row.map((tile) => tile.name))).toEqual(PLAIN)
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

  const second = await launch([`--orivon-flavour=${OUTSIDE.id}`], 'off', dir)
  try {
    const chrome = await chromeOf(second)
    expect(await featuredOf(second).then((row) => row.map((tile) => tile.name))).toEqual(PLAIN)
    await new Promise((resolve) => setTimeout(resolve, ABSENCE_SETTLE_MS))
    expect((await tabIds(chrome)).length).toBe(1)
    expect(existsSync(flavourFile(dir))).toBe(false)
  } finally {
    await closeElectron(second)
  }
}, TEST_TIMEOUT_MS)
