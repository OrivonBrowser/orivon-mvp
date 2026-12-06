// A load the loading screen covered reaches orivon://report with the time its page was shown: the milliseconds from the load's start to
// the cover going away because the page's document was ready, never an address. Driven through the test seam's gateway with a delay on
// every block, so the cover is up for the whole fetch and nothing leaves the machine.
import { afterAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors, launchElectron, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { ABSENCE_SETTLE_MS, delay, findChrome, HERMETIC_RESOLVER, waitFor, waitForTab } from '../support/smoke-helpers.mjs'
import { readReportPreview } from '../support/report-preview.js'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, waitForAddressBarStable, shellWindowCount } from '../support/e2e-helpers.js'
import { overlayShown, waitOverlay } from '../support/auth-support.js'
import { startFixtureGateway } from '../apps/ipfs-gateway/gateway.mjs'

const BLOCK_DELAY_MS = 3_000
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 2 + DEFAULT_ACTION_TIMEOUT_MS * 6 + APP_CLOSE_RACE_MS + 90_000

interface LoadReading { readonly namespace: string, readonly outcome: string, readonly ms: number, readonly shownMs?: number }

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

it('tells a report how long after the load began its page was shown, once the cover went away because the page was ready', async () => {
  const gateway = await startFixtureGateway({
    site: { 'index.html': '<!doctype html><meta charset="utf-8"><title>loading screen fixture</title><body>the page</body>' }
  }, { blockDelayMs: BLOCK_DELAY_MS })
  const site = gateway.roots['site']!
  const app = await launchElectron({
    appPath: '.',
    args: [HERMETIC_RESOLVER],
    env: { ORIVON_TEST_ETH_FIXTURES: JSON.stringify({}), ORIVON_TEST_IPFS_GATEWAYS: gateway.url, ORIVON_TEST_DOH: `${gateway.url}/dns-query` }
  })
  try {
    const listening = await waitFor(async () => await app.evaluate(() => { const seam = (globalThis as { __orivonDevEthFixtures?: { listening: boolean, start?: () => void } }).__orivonDevEthFixtures; seam?.start?.(); return seam?.listening === true }), 20_000)
    if (!listening) throw new Error('the verifier host never reported listening')
    await waitFor(async () => await shellWindowCount(app) === 2)
    const chrome = findChrome(app)
    await waitForAddressBarStable(chrome)

    const began = Date.now()
    await clickAddressBarRetrying(chrome, `ipfs://${site}`)
    await waitOverlay(app, 'loading-screen')
    const loaded = await waitForTab(chrome, { address: `ipfs://${site}/`, title: 'loading screen fixture' }, 60_000)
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
      return loads.length > 0
    })).toBe(true)

    // The page's step took the blocks' delay, so the load took at least that; the page was shown after the load's steps and before the cover was seen gone.
    const reading = loads[0]!
    expect(reading).toMatchObject({ namespace: 'ipfs:', outcome: 'loaded' })
    expect(reading.ms).toBeGreaterThanOrEqual(BLOCK_DELAY_MS)
    expect(reading.shownMs).toBeGreaterThanOrEqual(reading.ms)
    expect(reading.shownMs).toBeLessThanOrEqual(goneAfterMs)
    expect(JSON.stringify(reading)).not.toContain(site)
  } finally {
    await closeElectronApp(app)
    await gateway.close()
  }
}, TEST_TIMEOUT_MS)
