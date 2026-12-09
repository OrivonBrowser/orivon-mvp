// The search package's shipped Explore engine on a fresh profile: the Web3 mode is on and the chip names Explore, a search goes to
// Explore's address, the chip switches to the Web2 engine, and Settings holds the same choice. A fixture on port 0 stands in for the
// Web2 engine the profile names; no real engine is ever reached.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/search/e2e/e2e-search-engines-explore.test.ts
import { mkdir } from 'node:fs/promises'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors, closeElectron, mainOutput } from '../../../../test/support/launch-electron.mjs'
import { html, launchShell, startServer } from '../../../../test/support/qa-helpers.js'
import type { FixtureServer } from '../../../../test/support/qa-helpers.js'
import { openSettings, openTab, rowsOf, shootDropdown, tabAddresses, typeInBar, waitForRows } from '../../../../test/support/search-engine-ui-support.js'
import { activeTabInfo, waitFor } from '../../../../test/support/smoke-helpers.mjs'

const TEST_TIMEOUT_MS = 120_000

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

it('searches the Web3 with Explore on a fresh profile, switches to the Web2 from the chip, and keeps the choice in Settings', async () => {
  const { app, chrome } = await launchShell({ seedProfile: seed })
  try {
    // A new tab shows the chip with the mode on; it names both engines.
    expect(await waitFor(async () => await chipOf(chrome).isVisible())).toBe(true)
    expect(await chipOf(chrome).innerText()).toBe('Web3')
    expect(await chipOf(chrome).getAttribute('aria-pressed')).toBe('true')
    expect(await chipOf(chrome).getAttribute('aria-label')).toBe('Searching Web3 with Explore. Click to search Web2.')
    await shootDropdown(app, chrome, 'search-mode-chip')

    await typeInBar(chrome, 'free speech')
    expect((await waitForRows(app, 1))[0]).toContain('Explore')
    await chrome.keyboard.press('Enter')
    // The page itself cannot load without an IPFS route, so no source is found for the name and the bar writes it bare; the tab is sent to Explore's address, which is what is checked.
    expect(await waitFor(async () => (await addressOf(chrome)) === 'explore.orivonstack.eth/#/search?q=free+speech')).toBe(true)

    // The chip does not take the keyboard from the field, and the open dropdown names the other engine afterwards.
    await openTab(app, chrome)
    await typeInBar(chrome, 'cats')
    expect((await waitForRows(app, 1))[0]).toContain('Explore')
    await chipOf(chrome).click()
    expect(await waitFor(async () => (await chipOf(chrome).innerText()) === 'Web2')).toBe(true)
    expect(await chipOf(chrome).getAttribute('aria-pressed')).toBe('false')
    expect(await chrome.evaluate(() => document.activeElement?.id)).toBe('address')
    expect(await waitFor(async () => !(await rowsOf(app))[0]?.includes('Explore'))).toBe(true)
    await chrome.keyboard.press('Enter')
    expect(await waitFor(async () => (await tabAddresses(app)).includes(`${server.origin}/search?q=cats`))).toBe(true)

    // The chip is gone beside a loaded page's address, so it never reads as that site's own level.
    expect(await waitFor(async () => !(await chipOf(chrome).isVisible()))).toBe(true)

    // Settings holds the same choice, and changing it there moves the chip.
    const page = await openSettings(app, chrome)
    expect(await page.locator('#row-search-mode select').inputValue()).toBe('web2')
    expect(await page.locator('#row-search-web3-engine select').inputValue()).toBe('https://search-engines.orivon.eth#explore')
    await page.locator('#row-search-mode select').selectOption('web3')
    await chrome.click('#address')
    expect(await waitFor(async () => (await chipOf(chrome).innerText()) === 'Web3')).toBe(true)
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, TEST_TIMEOUT_MS)
