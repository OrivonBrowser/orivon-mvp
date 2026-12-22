// The first window never waits for the installed integrations to be put back; Settings > Integrations does. The test seam holds the putting back for a while after the
// window is shown (ORIVON_TEST_PUT_BACK_HOLD_MS): the window is up, the page that lists integrations draws no list at all, never an empty one, and once the hold ends it
// lists the installed integration, and web pages have waited for it.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-put-back-at-start.test.ts
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors, closeElectron, mainOutput } from '../support/launch-electron.mjs'
import { CODE, FEEDS_PATH, MINE, installedRow, seedGrant, seedInstalled, settingsPage } from '../support/integrations-page-support.js'
import { launchShell } from '../support/qa-helpers.js'
import { ABSENCE_SETTLE_MS, delay, waitFor } from '../support/smoke-helpers.mjs'

const TEST_TIMEOUT_MS = 180_000
/** Long enough to read the whole gap, and under the 20 s web pages wait for the putting back at most. */
const HOLD_MS = 14_000

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

const gateOpen = async (app: ElectronApplication): Promise<boolean> => await app.evaluate(async () => {
  const webReady = globalThis.__orivonDevStartup?.webReady
  return webReady === undefined ? true : await Promise.race([webReady.then(() => true), new Promise<boolean>((resolve) => { setTimeout(() => { resolve(false) }, 0) })])
})

it('shows the window before the installed integrations are put back, and lists them in Settings once they are, never an empty list first', async () => {
  const { app, chrome } = await launchShell({
    env: { ORIVON_TEST_PUT_BACK_HOLD_MS: String(HOLD_MS) },
    webReady: false,
    seedProfile: (dir: string) => {
      seedInstalled(dir, [installedRow(MINE, CODE)])
      seedGrant(dir, MINE)
    }
  })
  try {
    expect(await gateOpen(app)).toBe(false)
    expect(await app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows().map((window) => window.isVisible()))).toEqual([true])

    await chrome.evaluate((where) => { (window as unknown as { orivonShell: { openInternal: (page: string, path?: string) => void } }).orivonShell.openInternal('settings', where) }, `/integrations${FEEDS_PATH}`)
    expect(await waitFor(() => settingsPage(app) !== undefined)).toBe(true)
    const page = settingsPage(app) as Page
    await page.waitForLoadState('load')
    await delay(ABSENCE_SETTLE_MS)
    const listed = await page.locator('.integrations-body .index-list, .integrations-body .row').count()
    expect(await gateOpen(app), 'the hold ended before the page was read').toBe(false)
    expect(listed).toBe(0)

    await app.evaluate(async () => { await globalThis.__orivonDevStartup?.webReady })
    expect(await waitFor(async () => (await page.locator('.integrations-body').textContent() ?? '').includes(MINE.name))).toBe(true)
    expect(mainOutput(app)).toMatch(/\[integrations\] the installed integrations were put back in \d+ ms \(1 origins, 0 standards, \d+ principals\)/)
    expect(mainOutput(app)).toMatch(/\[startup\] web pages waited \d+ ms for the installed integrations to be put back/)
  } finally {
    await closeElectron(app)
  }
}, TEST_TIMEOUT_MS)
