// orivon://settings/integrations on Search: the mode the address bar searches in and one engine for each mode, chosen on the page and read
// back by Settings' Search section and the address bar's button, and the other way round, so the three never disagree. The person's own
// address is typed on the page, checked as it is typed, kept by Settings, and searched with by the address bar. A fixture on port 0
// stands in for the engine; no real search engine is reached.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/search/e2e/e2e-search-page.test.ts
import { writeFileSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import type { ElectronApplication, Locator, Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors, closeElectron, mainOutput } from '../../../../test/support/launch-electron.mjs'
import { openIntegrations, pressRowMenu, settingsPage } from '../../../../test/support/integrations-page-support.js'
import { html, launchShell, QA_TEST_TIMEOUT_MS, startServer } from '../../../../test/support/qa-helpers.js'
import type { FixtureServer } from '../../../../test/support/qa-helpers.js'
import { waitFor } from '../../../../test/support/smoke-helpers.mjs'

const SEARCH = '/type/search'
const PATH_LABEL = '.path-strip'

let server: FixtureServer
beforeAll(async () => {
  server = await startServer((_request, response) => { html(response, '<!doctype html><title>Found</title><body>Found</body>') })
})
afterAll(async () => {
  await server.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** A profile that starts with these settings. */
const seedSettings = (values: Record<string, unknown>) => async (dir: string): Promise<void> => {
  await mkdir(dir, { recursive: true })
  writeFileSync(join(dir, 'settings.json'), JSON.stringify({ version: 1, values }))
}

/** What the address bar's button says: it stands in the field once the person is in it, beside a page's own address. */
async function chipText (chrome: Page): Promise<string> {
  await chrome.click('#address')
  const chip = chrome.locator('#search-mode')
  await chip.waitFor({ state: 'visible' })
  return await chip.innerText()
}

const tabAddresses = async (app: ElectronApplication): Promise<string[]> =>
  await app.evaluate(({ webContents }) => webContents.getAllWebContents().map((wc) => wc.getURL()).filter((url) => url.startsWith('http://127.0.0.1')))

/** The engine radio of a panel, named as the page names it. */
const engineRadio = (page: Page, mode: 'Web3' | 'Web2', name: string): Locator => page.getByRole('radio', { name: new RegExp(`^${name} as the ${mode} search engine`) })

/** The switch's option: its radio is hidden, so the label is pressed. */
const modeOption = (page: Page, mode: 'Web3' | 'Web2'): Locator => page.locator('.seg-opt', { hasText: new RegExp(`^${mode}$`) })

/** The title of the panel in use, as written: the page draws it in capitals. */
const usedPanel = async (page: Page): Promise<string> => await page.locator('.engine-panel.used h3').textContent() ?? ''

/** The Search section of Settings, opened over the same window, and the page of the Integrations section again. */
async function openSettingsSearch (app: ElectronApplication, chrome: Page): Promise<Page> {
  await chrome.evaluate(() => { (window as unknown as { orivonShell: { openInternal: (page: string, path?: string) => void } }).orivonShell.openInternal('settings', '/search') })
  expect(await waitFor(() => settingsPage(app)?.url().startsWith('orivon://settings/search') === true)).toBe(true)
  const page = settingsPage(app) as Page
  await page.waitForSelector('#row-search-mode select')
  return page
}

async function openSearchPage (app: ElectronApplication, chrome: Page): Promise<Page> {
  const page = await openIntegrations(app, chrome, SEARCH)
  await page.locator('.search-page').waitFor()
  return page
}

it('draws the switch and both panels, and a choice made here is the one Settings and the address bar hold, and the other way round', async () => {
  const { app, chrome } = await launchShell()
  try {
    let page = await openSearchPage(app, chrome)
    expect(await page.locator('.type-title').textContent()).toBe('Search')

    // A new profile searches the Web3: the switch says so, and its panel is the one lit.
    expect(await page.locator('input[name="search-mode"]:checked').getAttribute('value')).toBe('web3')
    expect(await page.locator('.engine-switch-help').innerText()).toBe('You can also switch with the Web3 or Web2 button in the address bar while you type.')
    expect(await page.locator('.engine-panel h3').allTextContents()).toEqual(['Web3 search', 'Web2 search'])
    expect(await usedPanel(page)).toBe('Web3 search')
    expect(await page.locator('.engine-panel-status').allInnerTexts()).toEqual(['Used now', 'Used when you switch to Web2'])
    expect(await page.locator('.engine-foot').innerText()).toBe('Each mode keeps its own default, so switching between Web3 and Web2 never changes the engine of the other.')
    expect(await engineRadio(page, 'Web3', 'Orivon Search').isChecked()).toBe(true)
    expect(await engineRadio(page, 'Web3', 'Explore').isChecked()).toBe(false)
    expect(await engineRadio(page, 'Web2', 'DuckDuckGo').isChecked()).toBe(true)
    expect(await page.locator(PATH_LABEL).getAttribute('aria-label')).toContain('You type uniswap, searched on the Web3 with Orivon Search')
    expect(await chipText(chrome)).toBe('Web3')

    // The Web2 is chosen here: the panel in use changes, Settings holds it, and the button of the address bar says it.
    await modeOption(page, 'Web2').click()
    await waitFor(async () => (await usedPanel(page)) === 'Web2 search')
    expect(await page.locator('.engine-panel-status').allInnerTexts()).toEqual(['Used when you switch to Web3', 'Used now'])
    expect(await page.locator(PATH_LABEL).getAttribute('aria-label')).toContain('searched on the Web2 with DuckDuckGo')
    let settings = await openSettingsSearch(app, chrome)
    expect(await settings.locator('#row-search-mode select').inputValue()).toBe('web2')
    expect(await waitFor(async () => (await chipText(chrome)) === 'Web2')).toBe(true)

    // An engine for the Web2 changes that mode's engine only.
    page = await openSearchPage(app, chrome)
    await engineRadio(page, 'Web2', 'Brave Search').check()
    await waitFor(async () => await engineRadio(page, 'Web2', 'Brave Search').isChecked())
    expect(await engineRadio(page, 'Web2', 'DuckDuckGo').isChecked()).toBe(false)
    expect(await page.locator(PATH_LABEL).getAttribute('aria-label')).toContain('searched on the Web2 with Brave Search')
    settings = await openSettingsSearch(app, chrome)
    expect(await settings.locator('#row-search-engine select').inputValue()).toBe('https://search-engines.orivon.eth#brave')
    expect(await settings.locator('#row-search-web3-engine select').inputValue()).toBe('https://search-engines.orivon.eth#orivon-search')
    expect(await settings.locator('#row-search-mode select').inputValue()).toBe('web2')

    // Settings changes both, and the page drawn after shows them.
    await settings.locator('#row-search-engine select').selectOption('https://search-engines.orivon.eth#qwant')
    await settings.locator('#row-search-mode select').selectOption('web3')
    page = await openSearchPage(app, chrome)
    expect(await engineRadio(page, 'Web2', 'Qwant').isChecked()).toBe(true)
    expect(await page.locator('input[name="search-mode"]:checked').getAttribute('value')).toBe('web3')
    expect(await usedPanel(page)).toBe('Web3 search')
    expect(await waitFor(async () => (await chipText(chrome)) === 'Web3')).toBe(true)

    // The address bar's button moves the page that is open: no reload, no second reading.
    await chrome.locator('#search-mode').click()
    expect(await waitFor(async () => (await page.locator('input[name="search-mode"]:checked').getAttribute('value')) === 'web2')).toBe(true)
    expect(await usedPanel(page)).toBe('Web2 search')
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

/** What the page says when main refused a change: the red notice above the page. */
const refusedWith = async (page: Page): Promise<string> => (await page.locator('.banner.error:not(.blocked)').textContent()) ?? ''

it('turns an engine off from its menu and cannot choose it, Settings stops offering it, and turning it on gives it back', async () => {
  const { app, chrome } = await launchShell()
  try {
    const page = await openSearchPage(app, chrome)

    // With Orivon Search off, the only Web3 engine left is the last one of its mode: main refuses to turn it off with the words, and the row stays on and chosen.
    const orivonSearch = page.locator('.irow.engine-opt', { hasText: 'Orivon Search' })
    await pressRowMenu(orivonSearch)
    await page.getByRole('menuitem', { name: 'Turn off' }).click()
    expect(await waitFor(async () => await engineRadio(page, 'Web3', 'Orivon Search').isDisabled())).toBe(true)
    const explore = page.locator('.irow.engine-opt', { hasText: 'Explore' })
    await pressRowMenu(explore)
    await page.getByRole('menuitem', { name: 'Turn off' }).click()
    expect(await waitFor(async () => (await refusedWith(page)) === 'Turn on another Web3 engine first: the address bar always searches with one.')).toBe(true)
    expect(await engineRadio(page, 'Web3', 'Explore').isDisabled()).toBe(false)
    expect(await explore.locator('.engine-chip').innerText()).toBe('Default')

    const brave = page.locator('.irow.engine-opt', { hasText: 'Brave Search' })
    await pressRowMenu(brave)
    await page.getByRole('menuitem', { name: 'Turn off' }).click()
    expect(await waitFor(async () => await engineRadio(page, 'Web2', 'Brave Search').isDisabled())).toBe(true)
    expect(await brave.locator('.engine-chip').innerText()).toBe('Off')
    const settings = await openSettingsSearch(app, chrome)
    expect(await settings.locator('#row-search-engine select option[value="https://search-engines.orivon.eth#brave"]').count()).toBe(0)

    const again = await openSearchPage(app, chrome)
    await pressRowMenu(again.locator('.irow.engine-opt', { hasText: 'Brave Search' }))
    await again.getByRole('menuitem', { name: 'Turn on' }).click()
    expect(await waitFor(async () => !(await engineRadio(again, 'Web2', 'Brave Search').isDisabled()))).toBe(true)
    await engineRadio(again, 'Web2', 'Brave Search').check()
    const back = await openSettingsSearch(app, chrome)
    expect(await back.locator('#row-search-engine select').inputValue()).toBe('https://search-engines.orivon.eth#brave')
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

it('takes the person\'s own address typed on the page, warns before it is kept, and the address bar searches it', async () => {
  const { app, chrome } = await launchShell({ seedProfile: seedSettings({ 'search.mode': 'web2' }) })
  try {
    const page = await openSearchPage(app, chrome)
    expect(await page.locator('.engine-custom-input').count()).toBe(0)
    await page.getByRole('radio', { name: /^Your search address as the Web2 search engine/ }).check()
    const field = page.locator('.engine-custom-input')
    await field.waitFor()
    expect(await page.locator('.engine-custom-help').innerText()).toBe('It must start with https:// and have %s where your words go.')

    // An address a search cannot go to is said so while it is typed.
    await field.fill('search.example/?q=%s')
    expect(await page.locator('.engine-custom-problem').innerText()).toBe('It must start with https://')
    expect(await field.getAttribute('aria-invalid')).toBe('true')

    // The fixture's address is the loopback one Settings takes too; it is kept when the person is done, and Settings holds it.
    await field.fill(`${server.origin}/search?q=%s`)
    await field.press('Enter')
    expect(await waitFor(async () => (await page.locator('.engine-custom-problem').innerText()) === '')).toBe(true)
    const settings = await openSettingsSearch(app, chrome)
    expect(await settings.locator('#row-search-engine select').inputValue()).toBe('custom')
    expect(await settings.locator('#row-search-custom-url input').inputValue()).toBe(`${server.origin}/search?q=%s`)

    // The address bar searches it.
    await chrome.click('#address')
    await chrome.keyboard.press('ControlOrMeta+A')
    await chrome.keyboard.type('hello world')
    await chrome.keyboard.press('Enter')
    const target = `${server.origin}/search?q=hello+world`
    expect(await waitFor(async () => (await tabAddresses(app)).includes(target))).toBe(true)
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

it('draws the person\'s own address, kept in Settings, as the choice of the Web2 panel with its field', async () => {
  const { app, chrome } = await launchShell({ seedProfile: async (dir) => { await seedSettings({ 'search.mode': 'web2', 'search.engine': 'custom', 'search.customUrl': `${server.origin}/search?q=%s` })(dir) } })
  try {
    const page = await openSearchPage(app, chrome)
    expect(await page.getByRole('radio', { name: /^Your search address as the Web2 search engine/ }).isChecked()).toBe(true)
    expect(await page.locator('.engine-custom-input').inputValue()).toBe(`${server.origin}/search?q=%s`)
    expect(await page.locator('.engine-custom-problem').innerText()).toBe('')
    expect(await usedPanel(page)).toBe('Web2 search')
    expect(await page.locator(PATH_LABEL).getAttribute('aria-label')).toContain(`${server.origin}/search?q=uniswap`)
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)
