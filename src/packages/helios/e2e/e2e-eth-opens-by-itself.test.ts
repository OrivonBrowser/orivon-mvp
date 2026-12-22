// A .eth page that cannot be opened yet opens by itself once it can, with no click: the fixture name answers `not-synced`
// for a few seconds, as a light client still syncing does, and then serves the fixture site. The page reloads by a meta
// refresh under its own `default-src 'none'`, which only a real browser can show is honoured and adds no history entry.
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication } from 'playwright'
import { assertNoElectronSurvivors, launchElectron, DEFAULT_ACTION_TIMEOUT_MS } from '../../../../test/support/launch-electron.mjs'
import { findChrome, HERMETIC_RESOLVER, waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, runPhase, waitForAddressBarStable } from '../../../../test/support/e2e-helpers.js'
import { ipfsGatewayEnv, startNamedGateway } from '../../../../test/support/ipfs-gateway-names.js'

const SITE = { 'index.html': '<!doctype html><meta charset="utf-8"><title>opens by itself fixture</title><body>here</body>' }
const URL_ASKED = 'https://opens.eth/'
/** Long enough that the first load and at least one reload find it not synced. */
const NOT_SYNCED_MS = 8_000

const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS + DEFAULT_ACTION_TIMEOUT_MS * 4 + APP_CLOSE_RACE_MS + 120_000

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

interface Tab { readonly title: string, readonly entries: number, readonly text: string }

async function tab (app: ElectronApplication): Promise<Tab | undefined> {
  return await app.evaluate(async ({ webContents }, url) => {
    const wc = webContents.getAllWebContents().find((c) => c.getURL() === url)
    if (wc === undefined || wc.isLoading()) return undefined
    const text = await wc.executeJavaScript('document.documentElement.outerHTML') as string
    return { title: wc.getTitle(), entries: wc.navigationHistory.length(), text }
  }, URL_ASKED)
}

async function shown (app: ElectronApplication, title: string, within = 30_000): Promise<Tab | undefined> {
  let found: Tab | undefined
  await waitFor(async () => {
    const now = await tab(app).catch(() => undefined)
    if (now?.title === title) found = now
    return found !== undefined
  }, within)
  return found
}

it('[app:eth-page-opens-by-itself] a .eth page that cannot open yet says so, and opens by itself once it can', async () => {
  await runPhase('eth-opens-by-itself', async (check) => {
    const gateway = await startNamedGateway({ site: SITE })
    let app: ElectronApplication | undefined
    try {
      app = await launchElectron({
        appPath: '.',
        args: [HERMETIC_RESOLVER],
        env: { ORIVON_TEST_ETH_FIXTURES: JSON.stringify({ 'opens.eth': `ipfs://${gateway.roots['site']!}` }), ...ipfsGatewayEnv(gateway), ORIVON_TEST_ETH_NOT_SYNCED_MS: String(NOT_SYNCED_MS) }
      })
      const running = app
      await waitFor(() => running.windows().length === 2)
      const chrome = findChrome(running)
      await waitForAddressBarStable(chrome)
      await clickAddressBarRetrying(chrome, URL_ASKED)

      // A new profile's first page is let go once the packages it comes with are added.
      const waiting = await shown(running, 'Cannot verify this name yet', 60_000)
      check('the page first says it cannot verify yet', waiting !== undefined, JSON.stringify(waiting))
      check('and says that it opens by itself', waiting?.text.includes('This page opens by itself as soon as it can.') === true, waiting?.text)

      const opened = await shown(running, 'opens by itself fixture')
      check('the site is then served with no click', opened !== undefined, JSON.stringify(await tab(running)))
      check('and the reloads added no history entry', opened !== undefined && opened.entries === waiting?.entries, `${String(waiting?.entries)} -> ${String(opened?.entries)}`)
    } finally {
      if (app !== undefined) await closeElectronApp(app)
      await gateway.close()
    }
  })
}, TEST_TIMEOUT_MS)
