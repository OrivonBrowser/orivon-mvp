// The Integrations section is a body of Settings (orivon://settings/integrations): it keeps its element, the keyboard in it and its
// own part of the address, query and hash included, through a redraw Settings makes on its own, and back and forward bring the place
// it was at back. A grant made from outside moves the Settings state, which redraws the page; the body must not be drawn again.
// RUN THIS WITH:
//   node scripts/build-e2e.mjs && node scripts/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/shell-pages/e2e-settings-integrations-body.test.ts
import type { Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors, closeElectron, mainOutput } from '../support/launch-electron.mjs'
import { backLink, openFromIndex, openIntegrations } from '../support/integrations-page-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { devGrant, grantRequest, manifestOf } from '../support/web3sites-kept-support.js'

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

const DEEP = 'orivon://settings/integrations/type/extension/details?id=deep#top'
const NODES = 'orivon://settings/integrations/type/network-node'

const INDEX = 'orivon://settings/integrations'

/** The line of Settings' sidebar that is lit: the section's own, whichever place or index it shows. */
const litLine = async (page: Page): Promise<string | null> => await page.locator('.nav-item.current .nav-label').textContent()

/** The page's history moves one entry, as the browser's back and forward buttons move it. */
const move = async (page: Page, by: -1 | 1): Promise<void> => { await page.evaluate((steps) => { history.go(steps) }, by) }

it('keeps the body, its keyboard and a deep link with a query and a hash through a redraw of Settings, and restores the place on back and forward', async () => {
  const { app, chrome } = await launchShell()
  try {
    const page = await openIntegrations(app, chrome, '/type/extension/details?id=deep#top')
    expect(page.url()).toBe(DEEP)
    await page.getByText('This extension is not installed').waitFor()
    expect(await litLine(page)).toBe('Integrations')
    expect(await backLink(page).isVisible()).toBe(true)

    const body = await page.evaluateHandle(() => document.querySelector('.section-body') as Element)
    await page.locator('.add-from-site button', { hasText: 'Add from a site' }).focus()
    const focused = await page.evaluateHandle(() => document.activeElement)
    await page.evaluate(() => {
      const seen = window as unknown as { navDraws: number }
      seen.navDraws = 0
      new MutationObserver(() => { seen.navDraws += 1 }).observe(document.querySelector('.nav-list') as Element, { childList: true })
    })

    // A permission granted from outside reaches the Settings state, and Settings draws the page again.
    await devGrant(app, grantRequest('http://127.0.0.1:47521', manifestOf('app.orivon.settings-body-e2e', 'Settings body e2e')))
    expect(await waitFor(async () => await page.evaluate(() => (window as unknown as { navDraws: number }).navDraws) > 0)).toBe(true)

    expect(await body.evaluate((element) => element.isConnected && element === document.querySelector('.section-body'))).toBe(true)
    expect(await focused.evaluate((element) => element === document.activeElement)).toBe(true)
    expect(page.url()).toBe(DEEP)
    expect(await litLine(page)).toBe('Integrations')

    // From the place to the index by its link, then to a type by its row: three entries of history.
    await backLink(page).click()
    expect(await waitFor(() => page.url() === INDEX)).toBe(true)
    await openFromIndex(page, 'Network nodes')
    expect(await waitFor(() => page.url() === NODES)).toBe(true)
    expect(await page.locator('.integrations-body .type-title').textContent()).toBe('Network nodes')

    await move(page, -1)
    expect(await waitFor(() => page.url() === INDEX)).toBe(true)
    expect(await page.locator('a.index-row').count()).toBeGreaterThan(0)
    await move(page, -1)
    expect(await waitFor(() => page.url() === DEEP)).toBe(true)
    await page.getByText('This extension is not installed').waitFor()
    expect(await litLine(page)).toBe('Integrations')
    expect(await body.evaluate((element) => element.isConnected && element === document.querySelector('.section-body'))).toBe(true)

    await move(page, 1)
    await move(page, 1)
    expect(await waitFor(() => page.url() === NODES)).toBe(true)
    expect(await waitFor(async () => await page.locator('.integrations-body .type-title').textContent() === 'Network nodes')).toBe(true)
    expect(await body.evaluate((element) => element.isConnected && element === document.querySelector('.section-body'))).toBe(true)
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)
