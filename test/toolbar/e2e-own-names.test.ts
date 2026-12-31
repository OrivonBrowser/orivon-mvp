// Ways of writing addresses a person adds in Settings, Search, in the running shell: one is refused with the reason under its field, added, offered in the suggestions under the address bar
// for text that fits it, opened from there and never by Enter, changed, kept over a restart of the page, and removed, after which nothing is offered. Set ORIVON_UI_SHOTS_DIR to also
// write screenshots in both colour schemes.
import { writeFileSync } from 'node:fs'
import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { Locator, Page } from 'playwright'
import { assertNoElectronSurvivors, closeElectron, mainOutput } from '../support/launch-electron.mjs'
import { html, launchShell, startServer } from '../support/qa-helpers.js'
import type { FixtureServer } from '../support/qa-helpers.js'
import { openSettings, openTab, rowsOf, shootDropdown, shootPage, tabAddresses, typeInBar, userDataOf, waitForRows } from '../support/search-engine-ui-support.js'
import { waitFor } from '../support/smoke-helpers.mjs'

const TEST_TIMEOUT_MS = 120_000

let server: FixtureServer

beforeAll(async () => {
  server = await startServer((request, response) => {
    const title = `Page ${request.url ?? ''}`
    html(response, `<!doctype html><title>${title}</title><body><h1>${title}</h1></body>`)
  })
})
afterAll(async () => {
  await server.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** A profile that searches with the fixture, so Enter reaches no real engine. */
const seed = async (dir: string): Promise<void> => {
  await mkdir(dir, { recursive: true })
  writeFileSync(join(dir, 'settings.json'), JSON.stringify({ version: 1, values: { 'search.engine': 'custom', 'search.customUrl': `${server.origin}/search?q=%s`, 'search.mode': 'web2' } }))
}

const input = (page: Page, label: string): Locator => page.locator('.own-name-form .field', { hasText: label }).locator('input')
const itemNamed = (page: Page, name: string): Locator => page.locator('.own-name-item', { has: page.locator('.saved-name', { hasText: new RegExp(`^${name}$`) }) })

it('offers what a person added in Settings for the text that fits it, and opens it only when it is chosen', async () => {
  const { app, chrome } = await launchShell({ seedProfile: seed })
  try {
    const page = await openSettings(app, chrome)
    await page.evaluate(() => { document.querySelector('.own-names')?.scrollIntoView({ block: 'center' }) })
    expect(await page.locator('.own-names-empty').isVisible()).toBe(true)
    await page.locator('.own-name-add').click()
    expect(await page.evaluate(() => document.activeElement === document.querySelector('.own-name-form .field input'))).toBe(true)
    await input(page, 'Name').fill('My pages')
    await input(page, 'How you write it').fill('{name}')
    await input(page, 'What it opens').fill(`${server.origin}/{name}`)
    await page.keyboard.press('Enter')
    expect(await waitFor(async () => await page.locator('.own-name-form .problem', { hasText: 'Add a sign such as' }).count() === 1)).toBe(true)
    await input(page, 'How you write it').fill('~{name}')
    await input(page, 'What it opens').fill('javascript:{name}')
    await page.keyboard.press('Enter')
    expect(await waitFor(async () => await page.locator('.own-name-form .problem', { hasText: 'That does not make an address' }).count() === 1)).toBe(true)
    await shootPage(app, page, 'own-names-form-error')
    await input(page, 'What it opens').fill(`${server.origin}/{name}`)
    expect(await waitFor(async () => (await page.locator('.own-name-example').innerText()) === `~bob opens ${server.origin}/bob`)).toBe(true)
    await page.keyboard.press('Enter')
    await page.waitForSelector('.own-name-form', { state: 'hidden' })
    expect(await itemNamed(page, 'My pages').locator('kbd').innerText()).toBe('~{name}')
    await shootPage(app, page, 'own-names-list')
    const file = join(await userDataOf(app), 'own-names.json')
    expect(await waitFor(async () => (await readFile(file, 'utf8').catch(() => '')).includes('My pages'))).toBe(true)

    await openTab(app, chrome)
    await typeInBar(chrome, '~alice')
    expect(await waitFor(async () => (await rowsOf(app)).some((row) => row.includes('Open with My pages')))).toBe(true)
    const rows = await waitForRows(app, 2)
    expect(rows[0]).toContain('Search')
    expect(rows[1]).toContain('Open with My pages')
    await shootDropdown(app, chrome, 'own-names-offer')
    await chrome.keyboard.press('Enter')
    expect(await waitFor(async () => (await tabAddresses(app)).some((address) => address.startsWith(`${server.origin}/search?q=`)))).toBe(true)
    expect(await tabAddresses(app)).not.toContain(`${server.origin}/alice`)

    await typeInBar(chrome, '~alice')
    expect(await waitFor(async () => (await rowsOf(app))[1]?.includes('Open with My pages') === true)).toBe(true)
    await chrome.keyboard.press('ArrowDown')
    await chrome.keyboard.press('Enter')
    expect(await waitFor(async () => (await tabAddresses(app)).includes(`${server.origin}/alice`))).toBe(true)

    await openTab(app, chrome)
    const again = await openSettings(app, chrome)
    await itemNamed(again, 'My pages').locator('.own-name-edit').click()
    await input(again, 'Name').fill('Changed pages')
    await again.keyboard.press('Enter')
    await again.waitForSelector('.own-name-form', { state: 'hidden' })
    expect(await itemNamed(again, 'Changed pages').count()).toBe(1)
    await itemNamed(again, 'Changed pages').locator('.own-name-remove').click()
    await itemNamed(again, 'Changed pages').locator('button.armed').click()
    expect(await waitFor(async () => await again.locator('.own-name-item').count() === 0)).toBe(true)
    await openTab(app, chrome)
    await typeInBar(chrome, '~alice')
    expect((await waitForRows(app)).some((row) => row.includes('Open with'))).toBe(false)
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, TEST_TIMEOUT_MS)
