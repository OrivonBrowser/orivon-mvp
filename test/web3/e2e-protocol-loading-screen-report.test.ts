// A load the loading screen covered reaches orivon://report with the time its page was shown: the milliseconds from the load's start to the cover going
// away because the page's document was ready, never an address. The load is a name of the protocol of test/apps/integrations/fixture-protocol/ that takes its
// time (`slow`), so the cover is up for the whole mount and nothing leaves the machine.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/web3/e2e-protocol-loading-screen-report.test.ts
import { afterAll, expect, it } from 'vitest'
import { overlayShown, waitOverlay } from '../support/auth-support.js'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { readReportPreview } from '../support/report-preview.js'
import { ABSENCE_SETTLE_MS, delay, waitFor, waitForTab } from '../support/smoke-helpers.mjs'
import { withFixtureProtocol } from '../integrations/protocol-load-support.js'

const SLOW_MS = 8_000
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 2 + DEFAULT_ACTION_TIMEOUT_MS * 8 + APP_CLOSE_RACE_MS + SLOW_MS * 2 + 240_000

interface LoadReading { readonly namespace: string, readonly outcome: string, readonly ms: number, readonly shownMs?: number }

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

it('tells a report how long after the load began its page was shown, once the cover went away because the page was ready', async () => {
  await withFixtureProtocol(SLOW_MS, async (app, chrome) => {
    const began = Date.now()
    await clickAddressBarRetrying(chrome, 'fixproto://slow/')
    await waitOverlay(app, 'loading-screen')
    const loaded = await waitForTab(chrome, { address: 'fixproto://slow/', title: 'hello' }, SLOW_MS * 2)
    expect(loaded.ok).toBe(true)
    expect(await waitFor(async () => !await overlayShown(app, 'loading-screen'), 10_000)).toBe(true)
    const goneAfterMs = Date.now() - began
    await delay(ABSENCE_SETTLE_MS)

    await chrome.evaluate(() => { (window as unknown as { orivonShell: { runCommand: (id: string) => void } }).orivonShell.runCommand('report.open') })
    expect(await waitFor(() => app.windows().some((w) => w.url().startsWith('orivon://report') && !w.isClosed()))).toBe(true)
    const page = app.windows().find((w) => w.url().startsWith('orivon://report') && !w.isClosed())!
    await page.waitForSelector('#report-what')
    await page.fill('#report-what', 'the time a page was shown')
    let loads: LoadReading[] = []
    expect(await waitFor(async () => {
      const { report } = await readReportPreview<{ diagnostics?: { loads?: LoadReading[] } }>(page)
      loads = report?.diagnostics?.loads ?? []
      return loads.some((load) => load.shownMs !== undefined)
    })).toBe(true)

    // The mount took the protocol's time, so the load took at least that; the page was shown after the load's steps and before the cover was seen gone.
    expect(loads.filter((load) => load.shownMs !== undefined)).toHaveLength(1)
    const reading = loads.find((load) => load.shownMs !== undefined)!
    expect(reading).toMatchObject({ namespace: 'installed', outcome: 'loaded' })
    expect(reading.ms).toBeGreaterThanOrEqual(SLOW_MS)
    expect(reading.shownMs).toBeGreaterThanOrEqual(reading.ms)
    expect(reading.shownMs).toBeLessThanOrEqual(goneAfterMs)
    expect(JSON.stringify(reading)).not.toContain('slow')
    expect(JSON.stringify(reading)).not.toContain('fixproto')
  })
}, TEST_TIMEOUT_MS)
