// The new tab's search box says what it searches with: the engine of each mode at its start, the one in use highlighted, and the mode's pill at its end. The
// switch, the pill, the address bar's own chip, Settings and every open new tab hold one mode; a switch keeps what is typed and the keyboard in the field, and
// Enter goes to the engine shown. A fixture on port 0 stands in for a Web2 engine of the person's own; no real engine is ever reached.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/search/e2e/e2e-new-tab-search.test.ts
import { writeFileSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors, closeElectron, mainOutput, profileDirOf } from '../../../../test/support/launch-electron.mjs'
import { html, launchShell, startServer } from '../../../../test/support/qa-helpers.js'
import type { FixtureServer } from '../../../../test/support/qa-helpers.js'
import { openSettings, openTab } from '../../../../test/support/search-engine-ui-support.js'
import { navigateThroughSelfDestroyingView, waitFor } from '../../../../test/support/smoke-helpers.mjs'

const TEST_TIMEOUT_MS = 120_000

let server: FixtureServer
beforeAll(async () => {
  server = await startServer((request, response) => {
    html(response, `<!doctype html><title>Found ${new URL(request.url ?? '/', 'http://fixture.test').searchParams.get('q') ?? ''}</title>`)
  })
})
afterAll(async () => {
  await server.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const seedSettings = (values: Record<string, unknown>) => async (dir: string): Promise<void> => {
  await mkdir(dir, { recursive: true })
  writeFileSync(join(dir, 'settings.json'), JSON.stringify({ version: 1, values }))
}

const newTabs = (app: ElectronApplication): Page[] => app.windows().filter((page) => page.url().endsWith('/newtab/index.html'))
async function firstNewTab (app: ElectronApplication): Promise<Page> {
  expect(await waitFor(() => newTabs(app).length > 0)).toBe(true)
  const page = newTabs(app)[0] as Page
  await page.waitForSelector('html[data-settled="1"]')
  return page
}

interface Drawn { readonly mode: string | undefined, readonly pill: string, readonly mark: string | undefined, readonly bright: string[], readonly label: string | null, readonly sameLabel: boolean, readonly pressed: Array<string | null> }

/** What the search box shows: its mode, the pill's word and mark, which engines are drawn at full strength, and the words of the two controls. */
const drawnBy = async (page: Page): Promise<Drawn> => await page.evaluate(() => {
  const button = document.querySelector('#search-switch') as HTMLElement
  const pill = document.querySelector('#search-mode-mark') as HTMLElement
  // The transition of the highlight is ended, so its strength is read as it settles.
  for (const animation of document.getAnimations()) animation.finish()
  const engines = [...button.querySelectorAll<HTMLElement>('.search-engine')]
  return {
    mode: document.querySelector<HTMLElement>('#search-form')?.dataset['searchMode'],
    pill: pill.innerText,
    mark: pill.dataset['mark'],
    bright: engines.filter((engine) => getComputedStyle(engine).opacity === '1').map((engine) => engine.dataset['mode'] ?? ''),
    label: button.getAttribute('aria-label'),
    sameLabel: button.getAttribute('aria-label') === pill.getAttribute('aria-label'),
    pressed: [button.getAttribute('aria-pressed'), pill.getAttribute('aria-pressed')]
  }
})
const iconOf = async (page: Page, mode: 'web2' | 'web3'): Promise<string> => await page.evaluate((which) => {
  const icon = document.querySelector(`#search-switch .search-engine[data-mode="${which}"]`)?.firstElementChild
  return icon instanceof HTMLImageElement ? (icon.complete && icon.naturalWidth > 0 ? icon.src : 'not loaded') : icon?.tagName.toLowerCase() ?? 'none'
}, mode)
const isMode = async (page: Page, mode: 'web2' | 'web3'): Promise<boolean> => await waitFor(async () => (await drawnBy(page)).mode === mode)
const chip = (chrome: Page): ReturnType<Page['locator']> => chrome.locator('#search-mode')
const focused = async (page: Page): Promise<string | undefined> => await page.evaluate(() => document.activeElement?.id)

it('shows Orivon Search in use on a fresh profile, and one press puts every place that says the mode on DuckDuckGo and the Web2', async () => {
  const { app, chrome } = await launchShell()
  try {
    const page = await firstNewTab(app)
    const web3 = { mode: 'web3', pill: 'Web3', mark: 'Web3', bright: ['web3'], label: 'Searching Web3 with Orivon Search. Click to search Web2 with DuckDuckGo.', sameLabel: true, pressed: ['true', 'true'] }
    const web2 = { mode: 'web2', pill: 'Web2', mark: 'Web2', bright: ['web2'], label: 'Searching Web2 with DuckDuckGo. Click to search Web3 with Orivon Search.', sameLabel: true, pressed: ['false', 'false'] }
    expect(await waitFor(async () => (await drawnBy(page)).label === web3.label)).toBe(true)
    expect(await drawnBy(page)).toEqual(web3)
    for (const mode of ['web2', 'web3'] as const) expect(await waitFor(async () => (await iconOf(page, mode)).startsWith('data:image/svg+xml'))).toBe(true)
    // The Web2 engine is on the left and the Web3 one on the right, and the field is between the switch and the pill.
    const lefts = await page.evaluate(() => ['.search-engine[data-mode="web2"]', '.search-switch-arrows', '.search-engine[data-mode="web3"]', '#search-input', '#search-mode-mark'].map((selector) => document.querySelector(selector)?.getBoundingClientRect().left ?? -1))
    expect(lefts).toEqual([...lefts].sort((a, b) => a - b))

    await openTab(app, chrome)
    expect(await waitFor(() => newTabs(app).length === 2)).toBe(true)
    const other = newTabs(app).find((candidate) => candidate !== page) as Page

    // What is typed stays, the field keeps the keyboard, nothing is searched, and the engines keep their places.
    await other.fill('#search-input', 'free speech')
    await other.click('#search-switch')
    expect(await isMode(other, 'web2')).toBe(true)
    expect(await drawnBy(other)).toEqual(web2)
    expect(await other.inputValue('#search-input')).toBe('free speech')
    expect(await focused(other)).toBe('search-input')
    expect(await waitFor(async () => (await chip(chrome).textContent())?.trim() === 'Web2')).toBe(true)
    expect(await isMode(page, 'web2')).toBe(true)
    expect(newTabs(app)).toHaveLength(2)

    // The pill does the same, and so does the address bar's own chip.
    await other.click('#search-mode-mark')
    expect(await isMode(other, 'web3')).toBe(true)
    expect(await focused(other)).toBe('search-input')
    await chip(chrome).click()
    expect(await isMode(other, 'web2') && await isMode(page, 'web2')).toBe(true)

    // By keyboard: the switch is before the field and the pill after it, and neither sends the form.
    await other.bringToFront()
    await other.focus('#search-input')
    await other.keyboard.press('Shift+Tab')
    expect(await focused(other)).toBe('search-switch')
    await other.keyboard.press('Enter')
    expect(await isMode(other, 'web3')).toBe(true)
    await other.keyboard.press('Tab')
    await other.keyboard.press('Tab')
    expect(await focused(other)).toBe('search-mode-mark')
    await other.keyboard.press('Space')
    expect(await isMode(other, 'web2')).toBe(true)
    expect(await other.inputValue('#search-input')).toBe('free speech')
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, TEST_TIMEOUT_MS)

it('draws an engine chosen in Settings on a new tab that is already open, and keeps the mode over a restart', async () => {
  const first = await launchShell()
  const profile = profileDirOf(first.app) as string
  try {
    const page = await firstNewTab(first.app)
    expect(await waitFor(async () => (await iconOf(page, 'web2')).startsWith('data:image/'))).toBe(true)
    const [duck, orivonSearch] = [await iconOf(page, 'web2'), await iconOf(page, 'web3')]
    const settings = await openSettings(first.app, first.chrome)
    await settings.locator('#row-search-engine select').selectOption({ label: 'Brave Search' })
    await settings.locator('#row-search-web3-engine select').selectOption({ label: 'Explore' })
    expect(await waitFor(async () => (await drawnBy(page)).label === 'Searching Web3 with Explore. Click to search Web2 with Brave Search.')).toBe(true)
    for (const [mode, before] of [['web2', duck], ['web3', orivonSearch]] as const) {
      expect(await waitFor(async () => { const now = await iconOf(page, mode); return now.startsWith('data:image/') && now !== before })).toBe(true)
    }
    await settings.locator('#row-search-mode select').selectOption('web2')
    expect(await isMode(page, 'web2')).toBe(true)
  } finally {
    await closeElectron(first.app, { keepProfile: true })
  }
  const second = await launchShell({ reuseProfile: profile })
  try {
    const page = await firstNewTab(second.app)
    expect(await waitFor(async () => (await drawnBy(page)).label === 'Searching Web2 with Brave Search. Click to search Web3 with Explore.')).toBe(true)
    expect((await drawnBy(page)).pill).toBe('Web2')
  } finally {
    await closeElectron(second.app)
  }
}, TEST_TIMEOUT_MS * 2)

it('searches with the engine it shows in each mode, and draws the globe for an address of the person\'s own', async () => {
  const { app, chrome } = await launchShell({ seedProfile: seedSettings({ 'search.mode': 'web2', 'search.engine': 'custom', 'search.customUrl': `${server.origin}/search?q=%s` }) })
  try {
    const page = await firstNewTab(app)
    expect(await waitFor(async () => (await drawnBy(page)).label === 'Searching Web2. Click to search Web3 with Orivon Search.')).toBe(true)
    expect(await iconOf(page, 'web2')).toBe('svg')
    await page.fill('#search-input', 'cats')
    expect((await navigateThroughSelfDestroyingView(app, chrome, page, '#search-input', 'Enter', `${server.origin}/search?q=cats`)).navigated).toBe(true)

    await openTab(app, chrome)
    const next = await firstNewTab(app)
    await next.click('#search-switch')
    expect(await isMode(next, 'web3')).toBe(true)
    await next.fill('#search-input', 'cats')
    // The page itself cannot load with no IPFS route; the address the tab is sent to is what is checked.
    expect((await navigateThroughSelfDestroyingView(app, chrome, next, '#search-input', 'Enter', 'search.orivon.eth/?q=cats')).navigated).toBe(true)
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, TEST_TIMEOUT_MS)
