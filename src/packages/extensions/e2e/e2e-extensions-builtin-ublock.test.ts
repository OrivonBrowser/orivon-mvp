// uBlock Origin is the extension the Default Extensions package (`orivon.extensions`, which the build carries as the site `https://extensions.orivon.eth`) carries, not a row of its own: a new profile starts with it
// installed, on and pinned, added with no question and recorded as carried by that site and the file its declaration pins. A profile that held the copy an earlier start loaded from the build's unpacked folder has
// that copy taken over, with its extension id, its time of install and its choice to be off, and gets no second one. It is removed on the Extensions page like any extension, the next starts do not bring it back, and the
// package's page offers Add for it, which asks the extension install question naming the site: Cancel adds nothing, and Add installs it again, from the files the build holds for the site, pinned to the toolbar only as
// the person's own setting says (`extensions.pinInstalled`, off here): only the first start's install pins it.
// Every launch here has the default profile's switch on (`ORIVON_DEFAULT_PROFILE`), which the suite's launches leave off: with it off a start adds no extension a packet carries, and writes nothing about the packet.
// An extension a profile held before the registry of integrations existed has the one row any extension has, uBlock Origin's included.
//
// Needs the fetched package (`node scripts/build/fetch-bundled-extensions.mjs`) and fails, never skips, without it.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/extensions/e2e/e2e-extensions-builtin-ublock.test.ts
import { existsSync, readFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ElectronApplication } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { readRegistry } from '../../../main/extensions/registry-runner.js'
import { INTEGRATIONS_DIR } from '../../../main/integrations/stored-file.js'
import { PREINSTALLED_FILE } from '../../../main/preinstalled/record.js'
import { openIntegrations } from '../../../../test/support/integrations-page-support.js'
import { BUNDLED_UBLOCK_ORIGIN, seedFixture, seedPackedExtension, seedUnpackedUblockOrigin } from '../../../../test/support/extensions-fixtures.js'
import type { InstalledExtension } from '../../../main/extensions/registry.js'
import { assertNoElectronSurvivors, closeElectron, launchElectron, profileDirOf } from '../../../../test/support/launch-electron.mjs'
import { answerQuestion, noNativeDialogs, readQuestion, stubNativeDialogs, waitQuestion } from '../../../../test/support/question-support.js'
import { findChrome, HERMETIC_RESOLVER, waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { openExtensionsPage } from '../../../../test/extensions/extensions-e2e-helpers.js'

const TEST_TIMEOUT_MS = 480_000
const UBLOCK_ORIGIN_ID = 'fkgkibajhfbepljeaefdnfnegdcjomkh'
const UBLOCK_ORIGIN_ROW = `chrome-extension://${UBLOCK_ORIGIN_ID}`
const PACKAGE = 'orivon.extensions'
/** What the registry records of the copy the packet adds: the site that carries it, the declaration and the SHA-256 of the file the declaration pins. */
const HASH = (JSON.parse(readFileSync(join(import.meta.dirname, '../../../../resources/default-profile/bundled-extensions.json'), 'utf8')) as Array<{ declaration: string, sha256: string }>).find((entry) => entry.declaration === 'ublock-origin')?.sha256
const PACKET_ORIGIN = 'https://extensions.orivon.eth'
const CARRIED = { kind: 'site', origin: PACKET_ORIGIN, declarationId: 'ublock-origin', crxPath: 'ublock-origin.crx', hash: HASH }

interface Row { readonly id: string, readonly type: string, readonly state: string, readonly builtIn: boolean }

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

async function launched (options: { reuseProfile?: string, seed?: (dir: string) => void, defaultProfile?: 'on' | 'off' } = {}): Promise<ElectronApplication> {
  const app = await launchElectron({
    appPath: '.',
    args: [HERMETIC_RESOLVER],
    env: { ORIVON_DEFAULT_PROFILE: options.defaultProfile ?? 'on' },
    sandbox: true,
    ...(options.reuseProfile === undefined ? {} : { reuseProfile: options.reuseProfile }),
    ...(options.seed === undefined ? {} : { seedProfile: async (dir: string) => { options.seed?.(dir) } })
  })
  expect(await waitFor(() => { try { findChrome(app); return true } catch { return false } })).toBe(true)
  return app
}

const rowsOf = async (app: ElectronApplication): Promise<readonly Row[]> =>
  await app.evaluate(() => (globalThis as unknown as { __orivonDevIntegrations: { entries: () => readonly Row[] } }).__orivonDevIntegrations.entries().filter((row) => row.type === 'extension')) as readonly Row[]

const ublockRow = async (app: ElectronApplication): Promise<Row | undefined> => (await rowsOf(app)).find((row) => row.id === UBLOCK_ORIGIN_ROW)

const loadedIds = async (app: ElectronApplication): Promise<string[]> =>
  await app.evaluate(({ session }) => session.defaultSession.extensions.getAllExtensions().map((extension) => extension.id))

const installedIds = (dir: string): string[] => readRegistry(dir).map((entry) => entry.id)

const pinnedOnDisk = async (dir: string): Promise<unknown> => {
  try { return (JSON.parse(await readFile(join(dir, 'extensions', 'prefs.json'), 'utf8')) as { extensions: Record<string, { pinned: boolean }> }).extensions[UBLOCK_ORIGIN_ID]?.pinned } catch { return undefined }
}

/** Asks the extensions domain, as the Extensions view does. */
async function askExtensions (app: ElectronApplication, command: object): Promise<unknown> {
  const page = await openExtensionsPage(app)
  return await page.evaluate(async (body) => await (window as unknown as { orivonInternal: { request: (domain: string, command: unknown) => Promise<unknown> } }).orivonInternal.request('extensions', body), command)
}

/** What the Extensions view draws for uBlock Origin while it is installed: its switch, the chips of its card (where it came from, how far it reaches, how it was judged), the source its details name, and every Remove on the list and on its details. */
async function installedViewsOf (app: ElectronApplication): Promise<{ switches: number, chips: string, source: string, listRemoves: number, detailsRemoves: number }> {
  const list = await openExtensionsPage(app)
  const card = list.locator('.ext-card', { has: list.locator('.ext-name', { hasText: 'uBlock Origin' }) })
  await card.waitFor()
  const switches = await card.locator('.switch').count()
  const chips = (await card.locator('.ext-chip').allTextContents()).join('|')
  const listRemoves = await card.locator('button', { hasText: 'Remove' }).count()
  await card.locator('a', { hasText: 'Details' }).click()
  await list.locator('.d-head').waitFor()
  const source = await list.locator('.detail-row', { has: list.locator('.detail-label', { hasText: /^Source$/ }) }).locator('.detail-value').textContent() ?? ''
  return { switches, chips, source, listRemoves, detailsRemoves: await list.locator('.d-head button', { hasText: 'Remove' }).count() }
}

const cardCount = async (app: ElectronApplication): Promise<number> => {
  const page = await openExtensionsPage(app)
  return await page.locator('.ext-card', { has: page.locator('.ext-name', { hasText: 'uBlock Origin' }) }).count()
}

it('is carried by the Default Extensions package\'s site: removable, not brought back by a start, and added again by the package page after the install question', async () => {
  expect(existsSync(BUNDLED_UBLOCK_ORIGIN), 'run node scripts/build/fetch-bundled-extensions.mjs').toBe(true)
  expect(HASH, 'the build lists uBlock Origin').toMatch(/^[0-9a-f]{64}$/)

  // A new profile starts with the extension: installed, on, pinned, recorded as the site's, with the one row every extension has.
  const first = await launched()
  const dir = profileDirOf(first) as string
  try {
    expect(await waitFor(() => installedIds(dir).includes(UBLOCK_ORIGIN_ID))).toBe(true)
    expect(readRegistry(dir).find((entry) => entry.id === UBLOCK_ORIGIN_ID)).toMatchObject({ enabled: true, source: CARRIED })
    expect(await waitFor(async () => (await ublockRow(first))?.state === 'on')).toBe(true)
    expect(await rowsOf(first)).toMatchObject([{ id: UBLOCK_ORIGIN_ROW, builtIn: false, state: 'on' }])
    expect(await waitFor(async () => await pinnedOnDisk(dir) === true)).toBe(true)

    // The views give it a switch and a Remove: its card says it came from a site, and its details name the site that carries it and the file it pins.
    expect(await installedViewsOf(first)).toEqual({ switches: 1, chips: expect.stringMatching(/^From a site\|/), source: `ublock-origin.crx carried by ${PACKET_ORIGIN}`, listRemoves: 1, detailsRemoves: 1 })
  } finally {
    await closeElectron(first, { keepProfile: true })
  }

  // The next start leaves it as it was: the site's copy, on and pinned, loaded once.
  const recorded = await launched({ reuseProfile: dir })
  try {
    expect(readRegistry(dir).filter((entry) => entry.id === UBLOCK_ORIGIN_ID)).toHaveLength(1)
    expect(readRegistry(dir).find((entry) => entry.id === UBLOCK_ORIGIN_ID)).toMatchObject({ enabled: true, source: CARRIED })
    expect(await waitFor(async () => (await loadedIds(recorded)).includes(UBLOCK_ORIGIN_ID))).toBe(true)
    expect(await waitFor(async () => (await ublockRow(recorded))?.state === 'on')).toBe(true)
    expect(await pinnedOnDisk(dir)).toBe(true)

    // Removed on the Extensions page as any extension is: the registry, the running extension and its row go.
    expect(await askExtensions(recorded, { type: 'remove', id: UBLOCK_ORIGIN_ID })).toEqual({ ok: true })
    expect(await waitFor(() => !installedIds(dir).includes(UBLOCK_ORIGIN_ID))).toBe(true)
    expect(await waitFor(async () => !(await loadedIds(recorded)).includes(UBLOCK_ORIGIN_ID))).toBe(true)
    expect(await waitFor(async () => (await ublockRow(recorded)) === undefined)).toBe(true)
    expect(await cardCount(recorded)).toBe(0)
  } finally {
    await closeElectron(recorded, { keepProfile: true })
  }

  // Two starts later it is still not back, and nothing of it is listed.
  for (let start = 0; start < 2; start += 1) {
    const again = await launched({ reuseProfile: dir })
    try {
      expect(await waitFor(async () => (await rowsOf(again)).length === 0)).toBe(true)
      expect(installedIds(dir)).not.toContain(UBLOCK_ORIGIN_ID)
      expect(await loadedIds(again)).not.toContain(UBLOCK_ORIGIN_ID)
      expect(await cardCount(again)).toBe(0)
    } finally {
      await closeElectron(again, { keepProfile: true })
    }
  }

  // The package's page offers it, and Add asks the extension install question, naming the site: Cancel adds nothing, Add installs it, and the toolbar follows the person's setting, which is off.
  // The page is there with no integration, since the build lists the package, and what it carries is read from the files the build holds, which this run's resolver could not look up.
  const last = await launched({ reuseProfile: dir })
  try {
    await stubNativeDialogs(last)
    const page = await openIntegrations(last, findChrome(last), `/package/${PACKAGE}`)
    const extensions = page.locator('.pwo-card', { hasText: 'Browser extensions' })
    await extensions.waitFor({ timeout: 60_000 })
    const rows = await extensions.locator('.pwo-irow').evaluateAll((list) => list.map((each) => each.textContent ?? ''))
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatch(/^uBlock Origin/)

    const add = extensions.getByRole('button', { name: 'Add', exact: true })
    await add.click()
    const declined = await readQuestion(await waitQuestion(last, 120_000))
    expect(declined.title).toBe('Add \u201cuBlock Origin\u201d from extensions.orivon.eth?')
    expect(declined.buttons[0]).toBe('Cancel')
    await answerQuestion(last, 'Cancel')
    await add.waitFor({ timeout: 60_000 })
    expect(installedIds(dir)).not.toContain(UBLOCK_ORIGIN_ID)

    await add.click()
    const asked = await readQuestion(await waitQuestion(last, 120_000))
    expect(asked.title).toBe(declined.title)
    await answerQuestion(last, asked.buttons.find((label) => label !== 'Cancel') ?? '')
    expect(await waitFor(() => readRegistry(dir).some((entry) => entry.id === UBLOCK_ORIGIN_ID && entry.enabled), 120_000)).toBe(true)
    expect(readRegistry(dir).find((entry) => entry.id === UBLOCK_ORIGIN_ID)?.source).toEqual(CARRIED)
    expect(await waitFor(async () => (await loadedIds(last)).includes(UBLOCK_ORIGIN_ID))).toBe(true)
    expect(await waitFor(async () => (await ublockRow(last))?.state === 'on')).toBe(true)
    expect(await waitFor(async () => await pinnedOnDisk(dir) === false)).toBe(true)

    // The page reads Added, and the row is the one of any extension, listed under the package.
    await page.waitForFunction(() => [...document.querySelectorAll('.pwo-card')].some((card) => card.textContent?.includes('Browser extensions') === true && card.textContent.includes('Added')), undefined, { timeout: 60_000 })
    expect(await add.count()).toBe(0)
    expect(installedIds(dir).filter((id) => id === UBLOCK_ORIGIN_ID)).toHaveLength(1)
    expect(await noNativeDialogs(last)).toEqual([])
  } finally {
    await closeElectron(last)
  }
}, TEST_TIMEOUT_MS)

it('adds no extension to a profile started with the default profile off and writes nothing about the packet that carries it: a later start with it on adds the extension', async () => {
  const recordOf = (dir: string): string => { try { return readFileSync(join(dir, INTEGRATIONS_DIR, PREINSTALLED_FILE), 'utf8') } catch { return '' } }
  const off = await launched({ defaultProfile: 'off' })
  const dir = profileDirOf(off) as string
  try {
    // The packets are added before the first web page may load, so what is missing now is not on its way.
    expect(installedIds(dir)).toEqual([])
    expect(await rowsOf(off)).toEqual([])
    expect(await loadedIds(off)).not.toContain(UBLOCK_ORIGIN_ID)
    expect(await cardCount(off)).toBe(0)
    expect(recordOf(dir)).not.toContain('extensions.orivon.eth')
  } finally {
    await closeElectron(off, { keepProfile: true })
  }

  const on = await launched({ reuseProfile: dir })
  try {
    expect(await waitFor(() => installedIds(dir).includes(UBLOCK_ORIGIN_ID))).toBe(true)
    expect(readRegistry(dir).find((entry) => entry.id === UBLOCK_ORIGIN_ID)).toMatchObject({ enabled: true, source: CARRIED })
    expect(recordOf(dir)).toContain('extensions.orivon.eth')
  } finally {
    await closeElectron(on)
  }
}, TEST_TIMEOUT_MS)

it('gives each extension a profile held before the registry of integrations a row, uBlock Origin there as any other', async () => {
  const seeded: string[] = []
  const app = await launched({
    seed: (dir) => {
      seeded.push(seedFixture(dir, 'content-marker'), seedFixture(dir, 'network-perms'))
      seedPackedExtension(dir, BUNDLED_UBLOCK_ORIGIN, 'ublock')
    }
  })
  try {
    expect(seeded).toHaveLength(2)
    const wanted = [...seeded.map((id) => `chrome-extension://${id}`), UBLOCK_ORIGIN_ROW].sort()
    expect(await waitFor(async () => (await rowsOf(app)).map((row) => row.id).sort().join() === wanted.join())).toBe(true)
    const rows = await rowsOf(app)
    expect(rows.every((row) => !row.builtIn && row.state === 'on')).toBe(true)
    expect(existsSync(join(profileDirOf(app) as string, 'extensions', 'registry.json'))).toBe(true)
  } finally {
    await closeElectron(app)
  }
}, TEST_TIMEOUT_MS)

it('takes over the copy a profile loaded from the build\'s unpacked folder: one copy, the same extension id, time of install and choice to be off, and no question', async () => {
  let held: InstalledExtension | undefined
  const app = await launched({ seed: (dir) => { held = seedUnpackedUblockOrigin(dir, { enabled: false }) } })
  try {
    const dir = profileDirOf(app) as string
    expect(await waitFor(() => readRegistry(dir).some((entry) => entry.id === UBLOCK_ORIGIN_ID && entry.source.kind === 'site'))).toBe(true)
    const copies = readRegistry(dir).filter((entry) => entry.id === UBLOCK_ORIGIN_ID)
    expect(copies).toHaveLength(1)
    expect(copies[0]).toMatchObject({ id: held?.id, installedAt: held?.installedAt, enabled: false, source: CARRIED })
    expect(await loadedIds(app)).not.toContain(UBLOCK_ORIGIN_ID)
    expect(await rowsOf(app)).toMatchObject([{ id: UBLOCK_ORIGIN_ROW, builtIn: false }])
  } finally {
    await closeElectron(app)
  }
}, TEST_TIMEOUT_MS)
