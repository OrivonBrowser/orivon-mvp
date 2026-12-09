// Keywords, the engines list in Settings and the engine's own suggestions, in the running shell. A fixture on
// port 0 stands in for the search engine: /search and /kw answer a search, /suggest answers a typed prefix and
// records what the request carried. No real engine is ever reached. Set ORIVON_UI_SHOTS_DIR to also write
// screenshots in both colour schemes.
import { writeFileSync } from 'node:fs'
import { mkdir, readFile } from 'node:fs/promises'
import type { IncomingMessage } from 'node:http'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest'
import { assertNoElectronSurvivors, closeElectron, mainOutput } from '../support/launch-electron.mjs'
import { html, launchShell, startServer } from '../support/qa-helpers.js'
import type { FixtureServer } from '../support/qa-helpers.js'
import { itemNamed, formInput, loadInTab, openSettings, openTab, rowsOf, shootDropdown, shootPage, tabAddresses, typeInBar, userDataOf, waitForRows } from '../support/search-engine-ui-support.js'
import { ABSENCE_SETTLE_MS, delay, waitFor } from '../support/smoke-helpers.mjs'

const TEST_TIMEOUT_MS = 120_000

interface Seen { path: string, cookie: string | undefined, referer: string | undefined }
const WORDS = ['hello world', 'help desk', 'hero movie', 'heat map', 'hedgehog']

let server: FixtureServer
let seen: Seen[] = []

beforeAll(async () => {
  server = await startServer((request: IncomingMessage, response) => {
    const url = new URL(request.url ?? '/', 'http://fixture.test')
    seen.push({ path: `${url.pathname}?${url.searchParams.toString()}`, cookie: request.headers.cookie, referer: request.headers.referer })
    if (url.pathname === '/suggest') {
      const q = url.searchParams.get('q') ?? ''
      response.setHeader('content-type', 'application/json')
      response.end(JSON.stringify([q, WORDS.filter((word) => word.startsWith(q.toLowerCase()))]))
      return
    }
    if (url.pathname === '/login') response.setHeader('set-cookie', 'sid=abc; Path=/')
    const title = url.pathname === '/login' ? 'Logged in' : `Found ${url.searchParams.get('q') ?? ''}`
    html(response, `<!doctype html><title>${title}</title><body style="font:16px sans-serif"><h1>${title}</h1></body>`)
  })
})
beforeEach(() => { seen = [] })
afterAll(async () => {
  await server.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const suggestRequests = (): Seen[] => seen.filter((request) => request.path.startsWith('/suggest'))

/** A profile whose Web2 engine is the fixture, the engine `fx` searching it at /kw, and any more files. It searches the Web2 unless told the Web3, or told to leave the mode unset, as a fresh profile has it. */
function seed (more: { suggestions?: boolean, engines?: boolean, mode?: 'web3' | 'web2' | 'unset' } = {}) {
  return async (dir: string): Promise<void> => {
    await mkdir(dir, { recursive: true })
    const values: Record<string, unknown> = { 'search.engine': 'custom', 'search.customUrl': `${server.origin}/search?q=%s` }
    if (more.mode !== 'unset') values['search.mode'] = more.mode ?? 'web2'
    if (more.suggestions === true) values['search.suggestions'] = true
    writeFileSync(join(dir, 'settings.json'), JSON.stringify({ version: 1, values }))
    if (more.engines !== false) {
      writeFileSync(join(dir, 'search-engines.json'), JSON.stringify({
        version: 1, removedSeeds: [], engines: [{ id: 'e-fx', name: 'Fixture', keyword: 'fx', template: `${server.origin}/kw?q=%s` }]
      }))
    }
  }
}
const envFor = (): Record<string, string> => ({ ORIVON_TEST_SUGGEST_URL: `${server.origin}/suggest?q=%s` })


it('lists the engines in Settings, adds, edits, removes and makes one the default, and refuses a keyword already used', async () => {
  const { app, chrome } = await launchShell()
  try {
    const page = await openSettings(app, chrome)
    const names = await page.locator('.engine-item .engine-name').allInnerTexts()
    expect(names).toEqual(['DuckDuckGo', 'Startpage', 'Brave Search', 'Ecosia', 'Qwant', 'Mojeek', 'Bing', 'Google', 'Wikipedia', 'YouTube', 'GitHub', 'OpenStreetMap'])
    expect(await page.locator('.engine-item kbd').allInnerTexts()).toEqual(['ddg', 'sp', 'brave', 'eco', 'qw', 'mj', 'bing', 'g', 'w', 'yt', 'gh', 'map'])
    expect(await itemNamed(page, 'DuckDuckGo').locator('.badge.ok').innerText()).toBe('Default')
    // Built-in engines offer neither Edit nor Remove; site engines offer both.
    expect(await itemNamed(page, 'Google').locator('.engine-edit, .engine-remove').count()).toBe(0)
    expect(await itemNamed(page, 'Wikipedia').locator('.engine-edit, .engine-remove').count()).toBe(2)
    // The page draws itself again as each part of its state arrives, so the row can be replaced while a locator action waits for it to hold still.
    await page.evaluate(() => { document.querySelector('#row-search-engines')?.scrollIntoView({ block: 'nearest' }) })
    await shootPage(app, page, 'settings-engines')

    // The form opens on Name; Enter saves.
    await page.locator('.engine-add').click()
    expect(await page.evaluate(() => document.activeElement === document.querySelector('.engine-form .field input'))).toBe(true)
    await formInput(page, 'Name').fill('Fixture')
    await formInput(page, 'Keyword').fill('w')
    await formInput(page, 'Address').fill(`${server.origin}/kw?q=%s`)
    await page.keyboard.press('Enter')
    expect(await page.locator('.engine-form .problem', { hasText: 'already used by Wikipedia' }).count()).toBe(1)
    expect(await formInput(page, 'Keyword').getAttribute('aria-invalid')).toBe('true')
    await formInput(page, 'Address').fill('https://example.org/search')
    await formInput(page, 'Keyword').fill('fx')
    await page.keyboard.press('Enter')
    expect(await page.locator('.engine-form .problem', { hasText: 'Use an address that starts with' }).count()).toBe(1)
    await shootPage(app, page, 'settings-engines-form-error')
    await formInput(page, 'Address').fill(`${server.origin}/kw?q=%s`)
    await page.keyboard.press('Enter')
    await page.waitForSelector('.engine-form', { state: 'hidden' })
    expect(await itemNamed(page, 'Fixture').locator('kbd').innerText()).toBe('fx')

    // Escape cancels an edit without changing the engine.
    await itemNamed(page, 'Fixture').locator('.engine-edit').click()
    expect(await formInput(page, 'Name').inputValue()).toBe('Fixture')
    await formInput(page, 'Name').fill('Changed')
    await page.keyboard.press('Escape')
    await page.waitForSelector('.engine-form', { state: 'hidden' })
    expect(await itemNamed(page, 'Fixture').count()).toBe(1)
    await itemNamed(page, 'Fixture').locator('.engine-edit').click()
    await formInput(page, 'Name').fill('Fixture site')
    await page.keyboard.press('Enter')
    await page.waitForSelector('.engine-form', { state: 'hidden' })
    expect(await itemNamed(page, 'Fixture site').count()).toBe(1)

    // The file on disk follows.
    const file = join(await userDataOf(app), 'search-engines.json')
    expect(await waitFor(async () => (await readFile(file, 'utf8').catch(() => '')).includes('Fixture site'))).toBe(true)

    // Make default on the person's own engine picks Custom and its address, and the badge moves there.
    await itemNamed(page, 'Fixture site').locator('.engine-default').click()
    expect(await waitFor(async () => (await itemNamed(page, 'Fixture site').locator('.badge.ok').count()) === 1)).toBe(true)
    expect(await itemNamed(page, 'DuckDuckGo').locator('.badge.ok').count()).toBe(0)
    expect(await page.locator('#row-search-engine select').inputValue()).toBe('custom')
    expect(await page.locator('#row-search-custom-url input').inputValue()).toBe(`${server.origin}/kw?q=%s`)
    // A default that offers no suggestions says so and the switch is off limits.
    expect(await page.locator('#row-search-suggestions input').isDisabled()).toBe(true)
    expect(await page.locator('#row-search-suggestions .row-help').innerText()).toBe('Fixture site does not offer suggestions.')

    await itemNamed(page, 'Google').locator('.engine-default').click()
    expect(await waitFor(async () => (await itemNamed(page, 'Google').locator('.badge.ok').count()) === 1)).toBe(true)
    expect(await page.locator('#row-search-engine select').inputValue()).toBe('https://search-engines.orivon.eth#google')
    expect(await page.locator('#row-search-suggestions input').isDisabled()).toBe(false)
    expect(await page.locator('#row-search-suggestions .row-help').innerText()).toContain('Orivon sends what you type to Google.')

    // Remove asks twice, and a removed starting engine stays removed.
    await itemNamed(page, 'YouTube').locator('.engine-remove').click()
    expect(await itemNamed(page, 'YouTube').locator('.engine-remove').count()).toBe(0)
    await itemNamed(page, 'YouTube').locator('button.armed').click()
    expect(await waitFor(async () => (await itemNamed(page, 'YouTube').count()) === 0)).toBe(true)
    expect(await waitFor(async () => (await readFile(file, 'utf8').catch(() => '')).includes('seed-youtube'))).toBe(true)
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, TEST_TIMEOUT_MS)

it('searches the engine a keyword names, and only for a whole first word followed by text', async () => {
  const { app, chrome } = await launchShell({ seedProfile: seed() })
  try {
    await typeInBar(chrome, 'fx hello')
    const rows = await waitForRows(app, 1)
    expect(rows[0]).toContain('hello')
    expect(rows[0]).toContain('Search Fixture')
    await shootDropdown(app, chrome, 'search-engines-keyword')
    await chrome.keyboard.press('Enter')
    expect(await waitFor(async () => (await tabAddresses(app)).includes(`${server.origin}/kw?q=hello`))).toBe(true)

    // Whatever the case, and the terms are encoded as a search box does.
    await openTab(app, chrome)
    await typeInBar(chrome, 'FX Big Cats')
    await chrome.keyboard.press('Enter')
    expect(await waitFor(async () => (await tabAddresses(app)).includes(`${server.origin}/kw?q=Big+Cats`))).toBe(true)

    // A keyword alone is an ordinary search of the default engine.
    await openTab(app, chrome)
    await typeInBar(chrome, 'fx')
    const alone = await waitForRows(app, 1)
    expect(alone[0]).not.toContain('Search Fixture')
    await chrome.keyboard.press('Enter')
    expect(await waitFor(async () => (await tabAddresses(app)).includes(`${server.origin}/search?q=fx`))).toBe(true)

    // A keyword never takes the place of an address.
    await openTab(app, chrome)
    await typeInBar(chrome, 'fx.com')
    expect((await waitForRows(app, 1))[0]).toContain('Go to address')
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, TEST_TIMEOUT_MS)

it('asks the engine for suggestions only when the setting is on, and sends nothing with the request', async () => {
  // Off, the default: nothing is requested however the text is typed.
  const off = await launchShell({ seedProfile: seed(), env: envFor() })
  try {
    await typeInBar(off.chrome, 'he')
    expect((await waitForRows(off.app, 1))[0]).toContain('he')
    await delay(ABSENCE_SETTLE_MS + 400)
    expect(suggestRequests()).toEqual([])
    expect(await rowsOf(off.app)).toHaveLength(1)
  } finally {
    await closeElectron(off.app)
  }

  const { app, chrome } = await launchShell({ seedProfile: seed({ suggestions: true }), env: envFor() })
  try {
    // A cookie the engine's own site set, so a request that carried cookies would show it.
    await loadInTab(app, chrome, `${server.origin}/login`)
    await openTab(app, chrome)
    await typeInBar(chrome, 'he')
    const rows = await waitForRows(app, 5)
    expect(rows.slice(1).map((row) => row.trim())).toEqual(['hello world', 'help desk', 'hero movie', 'heat map'])
    expect(rows[0]).toContain('he')
    expect(suggestRequests()).toHaveLength(1)
    expect(suggestRequests()[0]).toMatchObject({ path: '/suggest?q=he', cookie: undefined, referer: undefined })
    await shootDropdown(app, chrome, 'search-engines-suggestions')

    // None for an address, a keyword search or one character.
    const before = suggestRequests().length
    for (const text of ['127.0.0.1:1234/x', 'fx hello', 'h']) {
      await typeInBar(chrome, text)
      await waitForRows(app, 1)
      await delay(ABSENCE_SETTLE_MS + 400)
      expect(suggestRequests()).toHaveLength(before)
    }

    // Picking one searches it, through the default engine and not through a keyword reading.
    await typeInBar(chrome, 'he')
    await waitForRows(app, 5)
    await chrome.keyboard.press('ArrowDown')
    expect((await chrome.evaluate(() => (document.querySelector('#address') as HTMLInputElement).value))).toBe('hello world')
    await chrome.keyboard.press('Enter')
    expect(await waitFor(async () => (await tabAddresses(app)).includes(`${server.origin}/search?q=hello+world`))).toBe(true)
    // The page request did carry the engine site's cookie: only the suggestion request went without.
    expect(seen.find((request) => request.path === '/search?q=hello+world')?.cookie).toContain('sid=abc')
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, TEST_TIMEOUT_MS)

it('asks for no suggestions in a private window, keeps keywords, and shows the list read-only', async () => {
  const { app, chrome } = await launchShell({ args: ['--orivon-private'], seedProfile: seed({ suggestions: true }), env: envFor() })
  try {
    await typeInBar(chrome, 'he')
    expect((await waitForRows(app, 1))[0]).toContain('he')
    await delay(ABSENCE_SETTLE_MS + 400)
    expect(suggestRequests()).toEqual([])

    await typeInBar(chrome, 'fx hello')
    expect((await waitForRows(app, 1))[0]).toContain('Search Fixture')
    await chrome.keyboard.press('Enter')
    expect(await waitFor(async () => (await tabAddresses(app)).includes(`${server.origin}/kw?q=hello`))).toBe(true)

    const page = await openSettings(app, chrome)
    expect(await itemNamed(page, 'Fixture').count()).toBe(1)
    expect(await page.locator(':is(.engine-add, .engine-edit, .engine-remove):visible').count()).toBe(0)
    expect(await page.locator('.engine-note').isVisible()).toBe(true)
    expect(await page.locator('#row-search-suggestions input').isDisabled()).toBe(true)
    expect(await page.locator('#row-search-suggestions .row-help').innerText()).toBe('Not used in a private window.')
    await shootPage(app, page, 'settings-engines-private')
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, TEST_TIMEOUT_MS)
