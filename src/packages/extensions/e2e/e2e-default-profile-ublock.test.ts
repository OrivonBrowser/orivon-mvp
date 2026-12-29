// What a new profile starts with from the Default Extensions package: uBlock Origin installed from the files of the package's site, and
// pinned to the toolbar. Set ORIVON_DEFAULT_PROFILE=on (this spec does) for the profile to start with the build's defaults; every other spec runs with it off.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/extensions/e2e/e2e-default-profile-ublock.test.ts
import { existsSync, readFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { readRegistry } from '../../../main/extensions/registry-runner.js'
import { assertNoElectronSurvivors, closeElectron, launchElectron, profileDirOf } from '../../../../test/support/launch-electron.mjs'
import { evaluateRetrying, findChrome, HERMETIC_RESOLVER, waitFor } from '../../../../test/support/smoke-helpers.mjs'

const TEST_TIMEOUT_MS = 240_000
const UBLOCK_ORIGIN_FILE = join(import.meta.dirname, '../../../../resources/default-profile/extensions/ublock-origin.crx')
const UBLOCK_ORIGIN_ID = 'fkgkibajhfbepljeaefdnfnegdcjomkh'
/** The SHA-256 the build's list pins uBlock Origin's file to: the hash the package's declaration holds, which the registry entry records. */
const UBLOCK_ORIGIN_HASH = (JSON.parse(readFileSync(join(import.meta.dirname, '../../../../resources/default-profile/bundled-extensions.json'), 'utf8')) as Array<{ declaration: string, sha256: string }>).find((entry) => entry.declaration === 'ublock-origin')?.sha256

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

const toolbarIds = async (chrome: Page): Promise<string[]> => await evaluateRetrying(chrome, () =>
  Array.from(document.querySelector('browser-action-list')?.shadowRoot?.querySelectorAll('.action') ?? []).map((el) => el.id))

it('starts a new profile with uBlock Origin installed from the package\'s files and pinned', async () => {
  expect(existsSync(UBLOCK_ORIGIN_FILE), 'run node scripts/build/fetch-bundled-extensions.mjs').toBe(true)
  const app = await launchElectron({
    appPath: '.',
    args: [HERMETIC_RESOLVER],
    env: { ORIVON_DEFAULT_PROFILE: 'on' },
    sandbox: true
  })
  expect(await waitFor(() => { try { findChrome(app); return true } catch { return false } })).toBe(true)
  const chrome = findChrome(app)
  const dir = profileDirOf(app) as string
  try {
    expect(await waitFor(() => readRegistry(dir).some((entry) => entry.id === UBLOCK_ORIGIN_ID && entry.enabled))).toBe(true)
    // It is the copy the packet `orivon.extensions` carries, added from the files of its site: unpacked into the profile as any carried extension is.
    const entry = readRegistry(dir).find((candidate) => candidate.id === UBLOCK_ORIGIN_ID)
    expect(entry?.source).toEqual({ kind: 'site', origin: 'https://extensions.orivon.eth', declarationId: 'ublock-origin', crxPath: 'ublock-origin.crx', hash: UBLOCK_ORIGIN_HASH })
    expect(entry?.path.startsWith(join(dir, 'extensions', UBLOCK_ORIGIN_ID))).toBe(true)
    expect(existsSync(join(dir, 'extensions', UBLOCK_ORIGIN_ID))).toBe(true)
    const prefsFile = join(dir, 'extensions', 'prefs.json')
    const pinnedOnDisk = async (): Promise<unknown> => { try { return (JSON.parse(await readFile(prefsFile, 'utf8')) as { extensions: Record<string, { pinned: boolean }> }).extensions[UBLOCK_ORIGIN_ID]?.pinned } catch { return undefined } }
    expect(await waitFor(async () => await pinnedOnDisk() === true)).toBe(true)
    expect(await waitFor(async () => (await toolbarIds(chrome)).includes(UBLOCK_ORIGIN_ID))).toBe(true)
  } finally {
    await closeElectron(app)
  }
}, TEST_TIMEOUT_MS)
