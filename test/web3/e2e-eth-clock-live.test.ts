// A `.eth` name on a computer whose clock is wrong, live and opt-in (ORIVON_LIVE_ETH=1; CI never sets it): the real light
// client in a build, the default servers, secure DNS on, no fixtures. The test build shifts the verifier host's clock as a wrong
// system clock would. A build is what is proven here: the correction tells Helios apart by the file its code runs from, which
// only a build changes. Needs the e2e build first, the IPFS node
// (node scripts/build/fetch-local-nodes.mjs) and the network.
//
//   ORIVON_LIVE_ETH=1 node scripts/build/build-e2e.mjs && ORIVON_LIVE_ETH=1 node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/web3/e2e-eth-clock-live.test.ts
import { afterAll, describe, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { assertNoElectronSurvivors, launchElectron, mainOutput } from '../support/launch-electron.mjs'
import { activeTabInfo, findChrome, waitFor } from '../support/smoke-helpers.mjs'
import { APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, waitForAddressBarStable } from '../support/e2e-helpers.js'

const LIVE = process.env['ORIVON_LIVE_ETH'] === '1'
/** A name whose website is on IPFS. */
const NAME = 'vitalik.eth'
const SYNC_WITHIN_MS = 150_000
const OPEN_WITHIN_MS = 120_000

/** What Settings, Web3, says of the light client. */
async function lightClientSays (app: ElectronApplication): Promise<string> {
  await findChrome(app).evaluate(() => { (window as unknown as { orivonShell: { openInternal: (page: string, path?: string) => void } }).orivonShell.openInternal('settings', '/web3') })
  let settings: Page | undefined
  await waitFor(() => { settings = app.windows().find((w) => w.url().startsWith('orivon://settings')); return settings !== undefined })
  if (settings === undefined) throw new Error('Settings did not open')
  const row = settings.locator('#row-web3-state .value')
  const read = async (): Promise<string> => (await row.textContent().catch(() => '')) ?? ''
  await waitFor(async () => /clock is/.test(await read()), 15_000)
  return await read()
}

describe.skipIf(!LIVE)('a .eth name on a computer whose clock is wrong, live', () => {
  afterAll(async () => {
    expect(await assertNoElectronSurvivors()).toEqual([])
  })

  it.each([
    ['3 minutes behind', -180_000, /clock is 3 minutes behind/],
    ['2 minutes ahead', 120_000, /clock is 2 minutes ahead/]
  ])('opens with the clock %s, and the light client says so', async (_label, offset, said) => {
    const app = await launchElectron({ appPath: '.', env: { ORIVON_ETH_LIGHT_CLIENT: 'on', ORIVON_SECURE_DNS: 'on', ORIVON_TEST_CLOCK_OFFSET_MS: String(offset) } })
    try {
      await waitFor(() => app.windows().length === 2)
      const chrome = findChrome(app)
      await waitForAddressBarStable(chrome)
      // Typing the name starts the verifier host; opening it waits until the light client follows the chain.
      await chrome.click('#address')
      await chrome.fill('#address', NAME)
      const synced = await waitFor(() => /light client synced at block \d+/.test(mainOutput(app)), SYNC_WITHIN_MS)
      expect(synced, mainOutput(app).split('\n').filter((line) => /\[verifier\]|light client/.test(line)).slice(-30).join('\n')).toBe(true)
      await clickAddressBarRetrying(chrome, NAME)
      const opened = await waitFor(async () => {
        const tab = await activeTabInfo(chrome)
        return (tab.address ?? '').startsWith(`ipfs://${NAME}`) && await app.evaluate(({ webContents }, name) => webContents.getAllWebContents().some((contents) => !contents.isDestroyed() && contents.getURL().includes(name) && !contents.isLoading() && /vitalik/i.test(contents.getTitle())), NAME)
      }, OPEN_WITHIN_MS)
      const page = opened ? '' : await app.evaluate(async ({ webContents }, name) => await (webContents.getAllWebContents().find((c) => !c.isDestroyed() && c.getURL().includes(name))?.executeJavaScript('document.body.innerText') ?? 'no page'), NAME)
      expect(opened, `${JSON.stringify(await activeTabInfo(chrome))}\n${String(page)}`).toBe(true)
      expect(await lightClientSays(app)).toMatch(said)
    } finally {
      await closeElectronApp(app, APP_CLOSE_RACE_MS)
    }
  }, SYNC_WITHIN_MS + OPEN_WITHIN_MS + 60_000)
})
