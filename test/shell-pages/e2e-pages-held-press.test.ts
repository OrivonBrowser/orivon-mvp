// A click that begins while the page is about to be drawn again: the press takes the keyboard from a field, which sends what was typed,
// or a change arrives from elsewhere, and the button is still down when the page redraws. The click is taken all the same.
// The Profiles page has its own in test/window/e2e-profiles.test.ts.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/shell-pages/e2e-pages-held-press.test.ts
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Locator, Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { installedRow, installRow, MINE, CODE, openIntegrations } from '../support/integrations-page-support.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { delay, waitFor } from '../support/smoke-helpers.mjs'

/** Longer than a page takes to ask main and draw the answer. */
const DRAWN_MS = 300
const bookmark = (id: string, title: string): object => ({ id, kind: 'url', title, url: `https://${id}.example/`, added: 1 })

let app: ElectronApplication
let chrome: Page

beforeAll(async () => {
  const launched = await launchShell({
    seedProfile: (dir: string) => { writeFileSync(join(dir, 'bookmarks.json'), JSON.stringify({ version: 2, roots: { bar: [bookmark('alpha', 'Alpha'), bookmark('bravo', 'Bravo')], other: [], reading: [] } })) }
  })
  app = launched.app
  chrome = launched.chrome
}, QA_TEST_TIMEOUT_MS)

afterAll(async () => {
  await closeElectron(app)
  expect(await assertNoElectronSurvivors()).toEqual([])
})

async function openPage (name: string, path = '/'): Promise<Page> {
  await chrome.evaluate(([page, at]) => { (window as unknown as { orivonShell: { openInternal: (page: string, path: string) => void } }).orivonShell.openInternal(page as string, at as string) }, [name, path])
  const found = (): Page | undefined => app.windows().find((window) => !window.isClosed() && window.url().startsWith(`orivon://${name}`))
  expect(await waitFor(() => found() !== undefined)).toBe(true)
  return found() as Page
}

const ask = async (page: Page, domain: string, command: object): Promise<unknown> =>
  await page.evaluate(async ([to, body]) => await (window as unknown as { orivonInternal: { request: (domain: string, command: unknown) => Promise<unknown> } }).orivonInternal.request(to as string, body), [domain, command] as const)

/** Presses `target`, lets go once `changed` holds and the page had the time to draw it. */
async function pressAcross (page: Page, target: Locator, changed: () => Promise<boolean>): Promise<void> {
  await target.hover()
  await page.mouse.down()
  expect(await waitFor(changed), 'the change happens while the button is down').toBe(true)
  await delay(DRAWN_MS)
  await page.mouse.up()
}

it('Settings goes to the section pressed straight after an address was typed', async () => {
  const page = await openPage('settings', '/behavior')
  await page.locator('#row-home-url input.text').fill('https://home.example')
  const homeSaved = async (): Promise<boolean> => JSON.stringify(await ask(page, 'settings', { type: 'get' })).includes('https://home.example')
  await pressAcross(page, page.locator('.nav-item[data-nav="downloads"]'), homeSaved)
  await expect.poll(() => new URL(page.url()).pathname).toBe('/downloads')
}, QA_TEST_TIMEOUT_MS)

it('Bookmarks selects the row pressed straight after another was renamed', async () => {
  const page = await openPage('bookmarks')
  const row = (id: string): Locator => page.locator(`.bm-row[data-id="${id}"]`)
  await row('alpha').click()
  await page.keyboard.press('F2')
  await row('alpha').locator('input').first().fill('Renamed')
  const renamed = async (): Promise<boolean> => JSON.stringify(await ask(page, 'bookmarks', { type: 'children', id: 'bar' })).includes('Renamed')
  await pressAcross(page, row('bravo'), renamed)
  await expect.poll(async () => await row('alpha').locator('.bm-title').textContent()).toBe('Renamed')
  expect(await row('bravo').getAttribute('aria-selected')).toBe('true')
}, QA_TEST_TIMEOUT_MS)

it('Integrations opens the package pressed while an integration is added', async () => {
  const page = await openIntegrations(app, chrome)
  const info = page.locator('.pwo-cap .pwo-info').first()
  const name = await page.locator('.pwo-cap').first().getAttribute('data-package')
  let added: Promise<void> | undefined
  await pressAcross(page, info, async () => {
    await (added ??= installRow(app, installedRow(MINE, CODE)))
    return JSON.stringify(await ask(page, 'integrations', { type: 'list' })).includes(MINE.name)
  })
  await expect.poll(() => new URL(page.url()).pathname).toBe(`/integrations/package/${name ?? ''}`)
}, QA_TEST_TIMEOUT_MS)
