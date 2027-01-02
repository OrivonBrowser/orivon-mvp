// How an Electron app's main process is told who it is (catalogue: Electron main process): the version of its own package.json,
// where the site's has four numbers, and an `electron` without what only a page has, by which a package tells the two apart.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/app-behaviours/e2e-app-electron-identity.test.ts
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { builtElectronApp } from './electron-app-support.js'
import { serveApp } from '../node-runtime/pinned-app.js'
import { closeElectronApp, navigateToFixture, waitForPageGlobal } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { launchShell } from '../support/qa-helpers.js'
import type { Manifest } from '../../src/contracts/index.js'

const ORIGIN = 'https://electron-identity.orivon.test'
const TITLE = 'electron identity e2e'
const SITE_VERSION = '2.105.0.1'

let app: ElectronApplication | undefined
let view: Page

beforeAll(async () => {
  app = (await launchShell()).app
  const manifest: Manifest = {
    orivonApiVersion: 0,
    id: 'app.orivon.electron-identity-e2e',
    name: 'electron identity e2e fixture',
    version: SITE_VERSION,
    entry: 'index.html',
    assets: ['boot.js', 'runtime.js', 'main.js'],
    capabilities: { fs: { quotaBytes: 1024 * 1024 } }
  }
  const served = await serveApp(app, ORIGIN, manifest, 'fs', await builtElectronApp('electron-identity-entry.ts', TITLE), [], [])
  expect(served, 'the fixture is registered for serving').toEqual({ granted: true, registered: true })
  view = await navigateToFixture(app, `${ORIGIN}/`, TITLE)
  await waitForPageGlobal(view, 'el')
}, 180_000)

afterAll(async () => {
  if (app !== undefined) await closeElectronApp(app)
  expect(await assertNoElectronSurvivors()).toEqual([])
}, 60_000)

/** Calls `window.el[name](...args)` in the page. */
const el = async (name: string, ...args: unknown[]): Promise<unknown> =>
  await view.evaluate(async ([call, values]) => await (window as unknown as { el: Record<string, (...a: unknown[]) => unknown> }).el[call as string]?.(...(values as unknown[])), [name, args] as const)

/** What the app is told after its next start, with a package.json of `version` among its files. */
async function toldWith (version: string): Promise<unknown> {
  await el('packed', version)
  await view.reload()
  await waitForPageGlobal(view, 'el')
  return await el('version')
}

it('[app:electron-app-is-told-its-own-version] app.getVersion() is the version in the package.json packed with the app, and the site\'s where that says none or 0.0.0', async () => {
  expect(await el('version'), 'with no package.json among the app\'s files').toBe(SITE_VERSION)
  expect(await toldWith('2.105.0')).toBe('2.105.0')
  expect(await toldWith('0.0.0')).toBe(SITE_VERSION)
}, 90_000)

it('[app:electron-main-has-nothing-only-a-page-has] main is given electron without ipcRenderer, contextBridge, webFrame and webUtils, one object by each of its names', async () => {
  expect(await el('given')).toEqual({ pageOnly: [], main: 'function', same: true })
}, 90_000)
