// uBlock Origin is the built-in entry of the Extension type: its row follows the extension's switch, the person has a switch
// and no Remove for it, every way to remove it is refused, a profile that lacks it lists it off and the next starts do not
// bring it back, and turning the row on installs the extension again from the copy a new profile gets, with no question. An extension a profile held before the registry of
// integrations existed has a row after the first start, and uBlock Origin there has no second one.
//
// Needs the fetched package (`node scripts/build/fetch-bundled-extensions.mjs`) and fails, never skips, without it.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/extensions/e2e-extensions-builtin-ublock.test.ts
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { readRegistry, writeRegistry } from '../../src/main/extensions/registry-runner.js'
import { openIntegrations } from '../support/integrations-page-support.js'
import { BUNDLED_UBLOCK_ORIGIN, seedFixture, seedPackedExtension } from '../support/extensions-fixtures.js'
import { assertNoElectronSurvivors, closeElectron, launchElectron, profileDirOf } from '../support/launch-electron.mjs'
import { findChrome, HERMETIC_RESOLVER, waitFor } from '../support/smoke-helpers.mjs'
import { openExtensionsPage } from './extensions-e2e-helpers.js'

const TEST_TIMEOUT_MS = 240_000
const UBLOCK_ORIGIN_ID = 'fkgkibajhfbepljeaefdnfnegdcjomkh'
const UBLOCK_ROW = { id: 'builtin:ublock', key: 'extension' }

interface Row { readonly id: string, readonly type: string, readonly state: string, readonly builtIn: boolean }

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

async function launched (options: { reuseProfile?: string, seed?: (dir: string) => void, defaultProfile?: boolean } = {}): Promise<ElectronApplication> {
  const app = await launchElectron({
    appPath: '.',
    args: [HERMETIC_RESOLVER],
    sandbox: true,
    ...(options.defaultProfile === true ? { env: { ORIVON_DEFAULT_PROFILE: 'on' } } : {}),
    ...(options.reuseProfile === undefined ? {} : { reuseProfile: options.reuseProfile }),
    ...(options.seed === undefined ? {} : { seedProfile: async (dir: string) => { options.seed?.(dir) } })
  })
  expect(await waitFor(() => { try { findChrome(app); return true } catch { return false } })).toBe(true)
  return app
}

const rowsOf = async (app: ElectronApplication): Promise<readonly Row[]> =>
  await app.evaluate(() => (globalThis as unknown as { __orivonDevIntegrations: { entries: () => readonly Row[] } }).__orivonDevIntegrations.entries().filter((row) => row.type === 'extension')) as readonly Row[]

const ublockRow = async (app: ElectronApplication): Promise<Row | undefined> => (await rowsOf(app)).find((row) => row.id === UBLOCK_ROW.id)

const loadedIds = async (app: ElectronApplication): Promise<string[]> =>
  await app.evaluate(({ session }) => session.defaultSession.extensions.getAllExtensions().map((extension) => extension.id))

const installedIds = (dir: string): string[] => readRegistry(dir).map((entry) => entry.id)

/** Asks the Integrations page for `command`, as the switch of a row does. */
async function askIntegrations (app: ElectronApplication, command: object): Promise<unknown> {
  const page = await openIntegrations(app, findChrome(app))
  return await page.evaluate(async (body) => await (window as unknown as { orivonInternal: { request: (domain: string, command: unknown) => Promise<unknown> } }).orivonInternal.request('integrations', body), command)
}

/** What the Extensions view draws for uBlock Origin while it is installed: its switch, and every Remove on the list and on its details. */
async function installedViewsOf (app: ElectronApplication): Promise<{ switches: number, listRemoves: number, detailsRemoves: number }> {
  const list = await openExtensionsPage(app)
  const card = list.locator('.ext-card', { has: list.locator('.ext-name', { hasText: 'uBlock Origin' }) })
  await card.waitFor()
  const switches = await card.locator('.switch').count()
  const listRemoves = await card.locator('button', { hasText: 'Remove' }).count()
  await card.locator('a', { hasText: 'Details' }).click()
  await list.locator('.d-head').waitFor()
  return { switches, listRemoves, detailsRemoves: await list.locator('.d-head button', { hasText: 'Remove' }).count() }
}

/** Asks the extensions domain, as the Extensions view does. */
async function askExtensions (app: ElectronApplication, command: object): Promise<unknown> {
  const page = await openExtensionsPage(app)
  return await page.evaluate(async (body) => await (window as unknown as { orivonInternal: { request: (domain: string, command: unknown) => Promise<unknown> } }).orivonInternal.request('extensions', body), command)
}

/** The card the Extensions list keeps for the built-in extension that is not installed: its text and whether it offers to turn it on. */
async function offCardOf (app: ElectronApplication): Promise<{ description: string, turnOn: number }> {
  const page = await openExtensionsPage(app)
  const card = page.locator('.ext-card.off', { has: page.locator('.ext-name', { hasText: 'uBlock Origin' }) })
  await card.waitFor()
  return { description: (await card.locator('.ext-desc').textContent()) ?? '', turnOn: await card.locator('button', { hasText: 'Turn on' }).count() }
}

it('has a switch and no Remove, refuses every removal, is listed off in a profile that lacks it, and comes back when the row is turned on', async () => {
  expect(existsSync(BUNDLED_UBLOCK_ORIGIN), 'run node scripts/build/fetch-bundled-extensions.mjs').toBe(true)

  // A new profile starts with the extension, and its row is on.
  const first = await launched({ defaultProfile: true })
  const dir = profileDirOf(first) as string
  try {
    expect(await waitFor(() => installedIds(dir).includes(UBLOCK_ORIGIN_ID))).toBe(true)
    expect(await waitFor(async () => (await ublockRow(first))?.state === 'on')).toBe(true)
    expect(await rowsOf(first)).toMatchObject([{ id: UBLOCK_ROW.id, builtIn: true, state: 'on' }])

    // The views give it a switch and no Remove, and the removals that remain are refused.
    expect(await installedViewsOf(first)).toEqual({ switches: 1, listRemoves: 0, detailsRemoves: 0 })
    expect(await askExtensions(first, { type: 'remove', id: UBLOCK_ORIGIN_ID })).toBeUndefined()
    expect(await askIntegrations(first, { type: 'remove', id: UBLOCK_ROW.id })).toMatchObject({ ok: false, reason: 'built-in' })
    expect(installedIds(dir)).toContain(UBLOCK_ORIGIN_ID)
    expect(await ublockRow(first)).toMatchObject({ builtIn: true, state: 'on' })
  } finally {
    await closeElectron(first, { keepProfile: true })
  }

  // A profile whose registry lacks the extension: the row stays, off, and the view offers the press that turns it on.
  writeRegistry(dir, readRegistry(dir).filter((entry) => entry.id !== UBLOCK_ORIGIN_ID))
  const lacking = await launched({ defaultProfile: true, reuseProfile: dir })
  try {
    expect(await waitFor(async () => (await ublockRow(lacking))?.state === 'off')).toBe(true)
    expect(await loadedIds(lacking)).not.toContain(UBLOCK_ORIGIN_ID)
    expect(await offCardOf(lacking)).toEqual({ description: 'Off.', turnOn: 1 })
    expect(await askIntegrations(lacking, { type: 'remove', id: UBLOCK_ROW.id })).toMatchObject({ ok: false, reason: 'built-in' })
    expect(await ublockRow(lacking)).toMatchObject({ builtIn: true, state: 'off' })
  } finally {
    await closeElectron(lacking, { keepProfile: true })
  }

  // Two starts later it is still not back, and the row is still listed, off.
  for (let start = 0; start < 2; start += 1) {
    const again = await launched({ defaultProfile: true, reuseProfile: dir })
    try {
      expect(await waitFor(async () => (await ublockRow(again)) !== undefined)).toBe(true)
      expect(await ublockRow(again)).toMatchObject({ builtIn: true, state: 'off' })
      expect(await offCardOf(again)).toEqual({ description: 'Off.', turnOn: 1 })
      expect(installedIds(dir)).not.toContain(UBLOCK_ORIGIN_ID)
      expect(await loadedIds(again)).not.toContain(UBLOCK_ORIGIN_ID)
    } finally {
      await closeElectron(again, { keepProfile: true })
    }
  }

  // The row turned on installs it again without a question; off and on again switch the extension itself.
  const last = await launched({ defaultProfile: true, reuseProfile: dir })
  try {
    const extensionsPage = await openExtensionsPage(last)
    await extensionsPage.locator('.ext-card.off button', { hasText: 'Turn on' }).click()
    expect(await waitFor(() => readRegistry(dir).some((entry) => entry.id === UBLOCK_ORIGIN_ID && entry.enabled))).toBe(true)
    expect(await waitFor(async () => (await loadedIds(last)).includes(UBLOCK_ORIGIN_ID))).toBe(true)
    expect(await waitFor(async () => (await ublockRow(last))?.state === 'on')).toBe(true)

    expect(await askIntegrations(last, { type: 'setState', ...UBLOCK_ROW, state: 'off' })).toEqual({ ok: true })
    expect(await waitFor(() => readRegistry(dir).some((entry) => entry.id === UBLOCK_ORIGIN_ID && !entry.enabled))).toBe(true)
    expect(await waitFor(async () => (await ublockRow(last))?.state === 'off')).toBe(true)
    expect(await loadedIds(last)).not.toContain(UBLOCK_ORIGIN_ID)

    expect(await askIntegrations(last, { type: 'setState', ...UBLOCK_ROW, state: 'on' })).toEqual({ ok: true })
    expect(await waitFor(async () => (await loadedIds(last)).includes(UBLOCK_ORIGIN_ID))).toBe(true)
    expect(await waitFor(async () => (await ublockRow(last))?.state === 'on')).toBe(true)
    expect(installedIds(dir).filter((id) => id === UBLOCK_ORIGIN_ID)).toHaveLength(1)
  } finally {
    await closeElectron(last)
  }
}, TEST_TIMEOUT_MS)

it('gives each extension a profile held before the registry of integrations a row, and uBlock Origin there only its built-in one', async () => {
  const seeded: string[] = []
  const app = await launched({
    seed: (dir) => {
      seeded.push(seedFixture(dir, 'content-marker'), seedFixture(dir, 'network-perms'))
      seedPackedExtension(dir, BUNDLED_UBLOCK_ORIGIN, 'ublock')
    }
  })
  try {
    expect(seeded).toHaveLength(2)
    const wanted = [...seeded.map((id) => `chrome-extension://${id}`), UBLOCK_ROW.id].sort()
    expect(await waitFor(async () => (await rowsOf(app)).map((row) => row.id).sort().join() === wanted.join())).toBe(true)
    const rows = await rowsOf(app)
    expect(rows.filter((row) => !row.builtIn).every((row) => row.state === 'on')).toBe(true)
    expect(rows.find((row) => row.id === UBLOCK_ROW.id)).toMatchObject({ builtIn: true, state: 'on' })
    expect(rows.some((row) => row.id === `chrome-extension://${UBLOCK_ORIGIN_ID}`)).toBe(false)
    expect(existsSync(join(profileDirOf(app) as string, 'extensions', 'registry.json'))).toBe(true)
  } finally {
    await closeElectron(app)
  }
}, TEST_TIMEOUT_MS)
