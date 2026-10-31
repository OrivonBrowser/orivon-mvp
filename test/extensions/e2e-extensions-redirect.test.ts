// Every way to ask for orivon://extensions lands on the Extensions type of orivon://integrations: the address typed in
// the bar (with a place below it and with a query), the chrome:// spelling, a bookmark saved on the old address, and a
// tab saved by a session on it. Each answer is the page itself, the tab's address and the view that was asked for.
//
// Run with `npm run test:e2e`, or directly:
//   node scripts/build-e2e.mjs && node scripts/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/extensions/e2e-extensions-redirect.test.ts
import { afterAll, expect, it } from 'vitest'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { assertNoElectronSurvivors, closeElectron, launchElectron } from '../support/launch-electron.mjs'
import { activeTabInfo, findChrome, HERMETIC_RESOLVER, waitFor } from '../support/smoke-helpers.mjs'
import { clickAddressBarRetrying } from '../support/e2e-helpers.js'
import { seedExtensions } from '../support/extensions-fixtures.js'
import { EXTENSIONS_PAGE_URL, waitForExtensionsPage } from './extensions-e2e-helpers.js'
import type { InstalledExtension } from '../../src/main/extensions/registry.js'

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const TEST_TIMEOUT_MS = 90_000
const CONTINUE = { version: 1, values: { 'startup.mode': 'continue' } }

async function launched (seed: (dir: string) => Promise<void>): Promise<{ app: ElectronApplication, chrome: Page }> {
  const app = await launchElectron({ appPath: '.', args: [HERMETIC_RESOLVER], seedProfile: seed, sandbox: true })
  expect(await waitFor(() => { try { findChrome(app); return true } catch { return false } })).toBe(true)
  return { app, chrome: findChrome(app) }
}

/** The tab's own page once it shows `place` of the Extensions type, and the address the bar shows for it. */
async function landedOn (app: ElectronApplication, chrome: Page, place: string): Promise<{ page: Page, address: string }> {
  const page = await waitForExtensionsPage(app)
  expect(await waitFor(() => page.url() === `${EXTENSIONS_PAGE_URL}${place}`)).toBe(true)
  expect(await waitFor(async () => ((await activeTabInfo(chrome)).address as string).includes('integrations/type/extension'))).toBe(true)
  return { page, address: (await activeTabInfo(chrome)).address as string }
}

async function typed (chrome: Page, url: string): Promise<void> {
  await clickAddressBarRetrying(chrome, url)
}

it('answers a typed orivon://extensions, below it and with a query, and chrome://extensions in the Integrations page', async () => {
  let seeded: readonly InstalledExtension[] = []
  const { app, chrome } = await launched(async (dir) => { seeded = seedExtensions(dir) })
  try {
    await typed(chrome, 'orivon://extensions')
    const list = await landedOn(app, chrome, '')
    expect(list.address).not.toContain('orivon://extensions')
    expect(await list.page.locator('.ext-view .ext-card .ext-name').allTextContents()).toEqual(expect.arrayContaining(seeded.map((ext) => ext.name)))

    await typed(chrome, 'orivon://extensions/shortcuts')
    const shortcuts = await landedOn(app, chrome, '/shortcuts')
    expect(shortcuts.address).toContain('integrations/type/extension/shortcuts')
    expect(await shortcuts.page.locator('.ext-tabs [aria-current="page"]').textContent()).toBe('Keyboard shortcuts')

    const { id, name } = seeded[0] as InstalledExtension
    await typed(chrome, `orivon://extensions/details?id=${id}`)
    const details = await landedOn(app, chrome, `/details?id=${id}`)
    expect(details.address).toContain(`integrations/type/extension/details?id=${id}`)
    expect(await details.page.locator('.ext-view h2').first().textContent()).toBe(name)

    await typed(chrome, 'chrome://extensions')
    const chromeSpelling = await landedOn(app, chrome, '')
    expect(chromeSpelling.address).not.toContain('chrome://')
    expect(await chromeSpelling.page.locator('.ext-tabs [aria-current="page"]').textContent()).toBe('My extensions')
  } finally {
    await closeElectron(app)
  }
}, TEST_TIMEOUT_MS)

it('opens a bookmark saved on orivon://extensions at the Extensions type', async () => {
  const bookmarks = JSON.stringify({
    version: 2,
    roots: { bar: [{ id: 'extsbookmark', kind: 'url', title: 'My extensions', url: 'orivon://extensions', favicon: null, added: 1 }], other: [], reading: [] }
  })
  const { app, chrome } = await launched(async (dir) => { await writeFile(join(dir, 'bookmarks.json'), bookmarks) })
  try {
    expect(await waitFor(async () => await chrome.locator('#bookmarks-list .bmitem').count() === 1)).toBe(true)
    await chrome.click('#bookmarks-list .bmitem >> nth=0')
    const landed = await landedOn(app, chrome, '')
    expect(landed.address).not.toContain('orivon://extensions')
  } finally {
    await closeElectron(app)
  }
}, TEST_TIMEOUT_MS)

it('brings back a tab a session saved on the old Extensions page at the Extensions type, keeping the place below it', async () => {
  const session = JSON.stringify({
    version: 1,
    clean: true,
    windows: [{
      bounds: { x: 0, y: 0, width: 1280, height: 800 },
      maximized: false,
      active: 0,
      tabs: [{ url: 'orivon://extensions/shortcuts', title: 'Extensions', pinned: false, internal: { page: 'extensions', path: '/shortcuts' } }]
    }]
  })
  const { app, chrome } = await launched(async (dir) => {
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'settings.json'), JSON.stringify(CONTINUE))
    await writeFile(join(dir, 'session.json'), session)
  })
  try {
    const restored = await landedOn(app, chrome, '/shortcuts')
    expect(restored.address).not.toContain('orivon://extensions')
  } finally {
    await closeElectron(app)
  }
}, TEST_TIMEOUT_MS)
