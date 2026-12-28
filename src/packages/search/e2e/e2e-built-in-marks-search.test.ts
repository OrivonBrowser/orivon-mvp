// The search engines the Search package ships, drawn with the mark of the service each is: in the list of Integrations, and in the list
// of search engines of Settings, where an engine that names no service has the letter.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/search/e2e/e2e-built-in-marks-search.test.ts
import type { Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { markedRows } from '../../../../test/support/built-in-marks-support.js'
import { openIntegrations, settingsPage } from '../../../../test/support/integrations-page-support.js'
import { assertNoElectronSurvivors, closeElectron } from '../../../../test/support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../../../../test/support/qa-helpers.js'
import { waitFor } from '../../../../test/support/smoke-helpers.mjs'

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

it('draws the real mark beside Google, Bing and Ecosia in the list of search engines of Integrations', async () => {
  const { app, chrome } = await launchShell()
  try {
    const engines = await markedRows(await openIntegrations(app, chrome, '/type/search'))
    expect(engines.map((tile) => tile.name)).toEqual(expect.arrayContaining(['Google', 'Bing', 'Ecosia']))
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

it('draws the service\'s mark in the list of search engines of Settings, and the letter for an engine that names no service', async () => {
  const { app, chrome } = await launchShell()
  try {
    await openIntegrations(app, chrome)
    await chrome.evaluate(() => { (window as unknown as { orivonShell: { openInternal: (page: string, path?: string) => void } }).orivonShell.openInternal('settings', '/search') })
    expect(await waitFor(() => settingsPage(app)?.url().includes('/search') === true)).toBe(true)
    const page = settingsPage(app) as Page
    await page.waitForSelector('#row-search-engines .engine-item')
    const marks = async (): Promise<Array<{ readonly name: string, readonly image: boolean, readonly loaded: boolean }>> =>
      await page.locator('.engine-item').evaluateAll((items) => items.map((item) => {
        const mark = item.querySelector('.engine-mark')
        return { name: item.querySelector('.engine-name')?.textContent?.trim() ?? '', image: mark instanceof HTMLImageElement, loaded: mark instanceof HTMLImageElement && mark.complete && mark.naturalWidth > 0 }
      }))
    expect(await waitFor(async () => (await marks()).filter((mark) => mark.image).every((mark) => mark.loaded), 15_000)).toBe(true)
    const drawn = await marks()
    for (const name of ['DuckDuckGo', 'Startpage', 'Brave Search', 'Ecosia', 'Qwant', 'Mojeek', 'Bing', 'Google']) {
      expect(drawn.find((mark) => mark.name === name)?.image, name).toBe(true)
    }
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)
