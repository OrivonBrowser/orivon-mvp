// The search package's first Web3 engine on a fresh profile: the Web3 mode is on and the chip names Orivon Search, a search goes to
// its address, the chip switches to the Web2 engine, and Settings holds the same choice. A fixture on port 0 stands in for the
// Web2 engine the profile names; no real engine is ever reached. A search typed over a loaded page is drawn as a pending address while the
// engine's name is checked, with no site mark, and nothing that acts on a site (a bookmark) takes the page being left for it.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/search/e2e/e2e-search-engines-explore.test.ts
import { mkdir, readFile } from 'node:fs/promises'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { closing, overlayOpen, overlayPage } from '../../../../test/support/bookmark-bubble-helpers.js'
import { pressCommand } from '../../../../test/support/e2e-helpers.js'
import { assertNoElectronSurvivors, closeElectron, mainOutput, profileDirOf } from '../../../../test/support/launch-electron.mjs'
import { html, launchShell, startServer } from '../../../../test/support/qa-helpers.js'
import type { FixtureServer } from '../../../../test/support/qa-helpers.js'
import { loadInTab, openSettings, openTab, rowsOf, shootDropdown, tabAddresses, typeInBar, waitForRows } from '../../../../test/support/search-engine-ui-support.js'
import { ABSENCE_SETTLE_MS, activeTabInfo, delay, waitFor, waitForTab } from '../../../../test/support/smoke-helpers.mjs'

const TEST_TIMEOUT_MS = 120_000
/** The name of the engine is checked offline for up to the light client's own wait, and the page ends in the one that says so. */
const NAME_CHECK_ENDS_MS = 90_000

let server: FixtureServer

beforeAll(async () => {
  server = await startServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://fixture.test')
    const title = `Found ${url.searchParams.get('q') ?? ''}`
    html(response, `<!doctype html><title>${title}</title><body style="font:16px sans-serif"><h1>${title}</h1></body>`)
  })
})
afterAll(async () => {
  await server.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** A profile whose Web2 engine is the fixture and whose search mode is left unset, as a fresh profile has it. */
async function seed (dir: string): Promise<void> {
  await mkdir(dir, { recursive: true })
  const values: Record<string, unknown> = { 'search.engine': 'custom', 'search.customUrl': `${server.origin}/search?q=%s` }
  writeFileSync(join(dir, 'settings.json'), JSON.stringify({ version: 1, values }))
}

const chipOf = (chrome: Page): ReturnType<Page['locator']> => chrome.locator('#search-mode')
const addressOf = async (chrome: Page): Promise<string> => String((await activeTabInfo(chrome) as { address?: string }).address)

it('searches the Web3 with Orivon Search on a fresh profile, switches to the Web2 from the chip, and keeps the choice in Settings', async () => {
  const { app, chrome } = await launchShell({ seedProfile: seed })
  try {
    // A new tab shows the chip with the mode on; it names both engines.
    expect(await waitFor(async () => await chipOf(chrome).isVisible())).toBe(true)
    expect(await chipOf(chrome).innerText()).toBe('Web3')
    expect(await chipOf(chrome).getAttribute('aria-pressed')).toBe('true')
    expect(await chipOf(chrome).getAttribute('aria-label')).toBe('Searching Web3 with Orivon Search. Click to search Web2.')
    await shootDropdown(app, chrome, 'search-mode-chip')

    await typeInBar(chrome, 'free speech')
    expect((await waitForRows(app, 1))[0]).toContain('Orivon Search')
    await chrome.keyboard.press('Enter')
    // The page itself cannot load without an IPFS route, so no source is found for the name and the bar writes it bare; the tab is sent to the engine's address, which is what is checked.
    expect(await waitFor(async () => (await addressOf(chrome)) === 'search.orivon.eth/?q=free+speech')).toBe(true)

    // The chip does not take the keyboard from the field, and the open dropdown names the other engine afterwards.
    await openTab(app, chrome)
    await typeInBar(chrome, 'cats')
    expect((await waitForRows(app, 1))[0]).toContain('Orivon Search')
    await chipOf(chrome).click()
    expect(await waitFor(async () => (await chipOf(chrome).innerText()) === 'Web2')).toBe(true)
    expect(await chipOf(chrome).getAttribute('aria-pressed')).toBe('false')
    expect(await chrome.evaluate(() => document.activeElement?.id)).toBe('address')
    expect(await waitFor(async () => !(await rowsOf(app))[0]?.includes('Orivon Search'))).toBe(true)
    await chrome.keyboard.press('Enter')
    expect(await waitFor(async () => (await tabAddresses(app)).includes(`${server.origin}/search?q=cats`))).toBe(true)

    // The chip is gone beside a loaded page's address, so it never reads as that site's own level.
    expect(await waitFor(async () => !(await chipOf(chrome).isVisible()))).toBe(true)

    // Settings holds the same choice, and changing it there moves the chip.
    const page = await openSettings(app, chrome)
    expect(await page.locator('#row-search-mode select').inputValue()).toBe('web2')
    expect(await page.locator('#row-search-web3-engine select').inputValue()).toBe('https://search-engines.orivon.eth#orivon-search')
    await page.locator('#row-search-mode select').selectOption('web3')
    await chrome.click('#address')
    expect(await waitFor(async () => (await chipOf(chrome).innerText()) === 'Web3')).toBe(true)
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, TEST_TIMEOUT_MS)

/** The addresses of the bookmarks the profile holds on disk (writes are debounced). */
async function savedUrls (app: ElectronApplication): Promise<string[]> {
  try {
    const file = JSON.parse(await readFile(join(profileDirOf(app) as string, 'bookmarks.json'), 'utf8')) as { roots: Record<string, Array<{ url?: string }>> }
    return Object.values(file.roots).flat().flatMap((node) => node.url === undefined ? [] : [node.url])
  } catch {
    return []
  }
}

it('draws a search typed over a loaded page as a pending address while the engine\'s name is checked, with no site mark, and bookmarks nothing of the page it leaves', async () => {
  const { app, chrome } = await launchShell({ seedProfile: seed })
  const display = chrome.locator('#address-display')
  const pendingMark = async (): Promise<string | null> => await display.getAttribute('data-pending')
  try {
    // The page the tab holds is saved first, so Mod+D and the star could read it as the page the bar now names. The key does reach it: the bubble opens.
    const held = `${server.origin}/held`
    await loadInTab(app, chrome, held)
    await pressCommand(app, '/held', 'bookmark.toggle')
    const bubble = await overlayPage(app)
    await closing(async () => await bubble.keyboard.press('Escape'))
    expect(await waitFor(async () => !(await overlayOpen(app)))).toBe(true)
    expect((await waitForTab(chrome, { bookmarked: true })).ok).toBe(true)
    expect(await waitFor(async () => (await savedUrls(app)).join() === held)).toBe(true)

    await typeInBar(chrome, 'free speech')
    expect((await waitForRows(app, 1))[0]).toContain('Orivon Search')
    await chrome.keyboard.press('Enter')

    // The bar names the engine's address at once and draws it as not loaded yet; the page the tab holds is still on screen and is still the held page.
    expect(await waitFor(async () => (await addressOf(chrome)) === 'search.orivon.eth/?q=free+speech' && (await pendingMark()) === 'true')).toBe(true)
    expect(await display.locator('.address-note').innerText()).toBe('Loading')
    expect(await app.evaluate(({ webContents }) => webContents.getAllWebContents().some((wc) => wc.getURL().endsWith('/held') && !wc.isDestroyed()))).toBe(true)

    // No site mark is drawn for it, and the star is not filled by the page being left being saved.
    expect(await chrome.locator('#web3-mark').isHidden()).toBe(true)
    expect(await chrome.locator('#site-permissions-btn').isHidden()).toBe(true)
    expect((await activeTabInfo(chrome)).bookmarked).toBe(false)

    // Mod+D acts on nothing: no bubble, and the saved page stays the one saved before, never under the engine's name.
    await pressCommand(app, '/held', 'bookmark.toggle')
    await delay(ABSENCE_SETTLE_MS)
    expect(await overlayOpen(app)).toBe(false)
    expect(await savedUrls(app)).toEqual([held])

    // The pending address ends with the load, whatever it ends in.
    expect(await waitFor(async () => (await pendingMark()) === 'false', NAME_CHECK_ENDS_MS)).toBe(true)
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, NAME_CHECK_ENDS_MS + TEST_TIMEOUT_MS)
