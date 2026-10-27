// A .eth name that keeps data in this browser is offered its plain-HTTP server, not loaded from it, when its IPFS files cannot be had: the
// origin's storage is the same whichever record loaded the name, and a page anyone on the network can change would read it.
//   - `kept.eth` loads from IPFS and writes to its local storage; on the next run its contenthash names files no one serves, and with the
//     HTTP row On the tab shows the page that offers the server, the server is asked nothing, and pressing the offer loads the server's page;
//   - `fresh.eth`, never opened, has the same records and keeps nothing: it loads from the HTTP server with no offer.
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ElectronApplication } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { DEFAULT_LOAD_ORDER, ROW_WORDS, encodeLoadOrder, setMode } from '../../src/protocols/resolution/load-order.js'
import { startFixtureGateway } from '../apps/ipfs-gateway/gateway.mjs'
import { assertNoElectronSurvivors, launchElectron, profileDirOf, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { ABSENCE_SETTLE_MS, evaluateRetrying, findChrome, findViewShowing, HERMETIC_RESOLVER, waitFor, waitForTab } from '../support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, runPhase, waitForAddressBarStable } from '../support/e2e-helpers.js'
import { pageValue } from './first-visit-support.js'
import { startRecordServer } from './record-server-support.js'
import { tracing } from './reask-support.js'

const LOAD_TIMEOUT_MS = 60_000
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 2 + DEFAULT_ACTION_TIMEOUT_MS * 16 + APP_CLOSE_RACE_MS * 2 + LOAD_TIMEOUT_MS * 6
const OFFER_TITLE = 'Cannot check this site right now'
/** A well-formed CID no gateway or node serves: where a name's contenthash points once its owner's files are gone. */
const GONE_CID = 'bafybeiczsscdsbs7ffqz55asqdf3smv6klcw3gofszvwlyarci47bgf354'

const page = (title: string): string => `<!doctype html><meta charset="utf-8"><title>${title}</title><body>${title}</body>`

/** The files of a site as its owner publishes them on IPFS: a page that writes to its local storage and says it ran. */
const ipfsSite = (title: string): Record<string, string> => ({
  'index.html': `<!doctype html><meta charset="utf-8"><title>${title}</title><body>${title}<script src="app.js"></script></body>`,
  'app.js': 'localStorage.setItem("seen", "yes"); document.body.dataset.ran = "ipfs"'
})

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

it('[app:plain-http-offered-for-a-site-that-keeps-data] offers the plain-HTTP server of a site that keeps data, fetches nothing from it first, and loads a site that keeps nothing', async () => {
  await runPhase('eth-plain-http-site-data', async (record) => {
    const check = tracing(record)
    const gateway = await startFixtureGateway({ kept: ipfsSite('kept from ipfs'), fresh: ipfsSite('fresh from ipfs') })
    const keptServer = await startRecordServer({ files: { '/': page('kept from http'), '/more.html': page('kept more from http') } })
    const freshServer = await startRecordServer({ files: { '/': page('fresh from http') } })
    const fixturesOf = (ipfs: { readonly kept: string, readonly fresh: string }): string => JSON.stringify({
      'kept.eth': { contenthash: `ipfs://${ipfs.kept}`, 'content.http': keptServer.url },
      'fresh.eth': { contenthash: `ipfs://${ipfs.fresh}`, 'content.http': freshServer.url }
    })
    const order = encodeLoadOrder(setMode(DEFAULT_LOAD_ORDER, 'http', 'on'))
    let app: ElectronApplication | undefined
    const launch = async (fixtures: string, reuse?: string): Promise<{ app: ElectronApplication, chrome: ReturnType<typeof findChrome> }> => {
      const started = await launchElectron({
        appPath: '.',
        args: [HERMETIC_RESOLVER],
        ...(reuse === undefined ? {} : { reuseProfile: reuse }),
        seedProfile: async (profile: string) => {
          if (reuse === undefined) await writeFile(join(profile, 'settings.json'), JSON.stringify({ version: 1, values: { 'web3.loadOrder': order } }))
        },
        env: {
          ORIVON_TEST_ETH_FIXTURES: fixtures,
          ORIVON_TEST_RECORD_URLS_ON_LOOPBACK: '1',
          ORIVON_TEST_IPFS_GATEWAYS: gateway.url,
          ORIVON_TEST_DOH: `${gateway.url}/dns-query`,
          ORIVON_TEST_BACKGROUND_PIN_DELAY_MS: '600000'
        }
      })
      const listening = await waitFor(async () => await started.evaluate(() => { const seam = (globalThis as { __orivonDevEthFixtures?: { listening: boolean, start?: () => void } }).__orivonDevEthFixtures; seam?.start?.(); return seam?.listening === true }), 20_000)
      if (!listening) throw new Error('the verifier host never reported listening')
      await waitFor(() => started.windows().length === 2)
      const chrome = findChrome(started)
      await waitForAddressBarStable(chrome)
      return { app: started, chrome }
    }
    try {
      const first = await launch(fixturesOf({ kept: gateway.roots['kept']!, fresh: gateway.roots['fresh']! }))
      app = first.app
      const userData = profileDirOf(app) as string
      await clickAddressBarRetrying(first.chrome, 'kept.eth')
      check('kept.eth loads from IPFS', (await waitForTab(first.chrome, { title: 'kept from ipfs' }, LOAD_TIMEOUT_MS)).ok)
      check('and its page wrote to local storage', await waitFor(async () => await pageValue(app as ElectronApplication, 'https://kept.eth/', 'localStorage.getItem("seen")') === 'yes', 20_000))
      await closeElectronApp(app, APP_CLOSE_RACE_MS, { keepProfile: true })

      const second = await launch(fixturesOf({ kept: GONE_CID, fresh: GONE_CID }), userData)
      app = second.app
      // A page the first run never opened, since the one it did is in the browser's own cache and is not asked of the verifier again.
      await clickAddressBarRetrying(second.chrome, 'kept.eth/more.html')
      const offered = await waitForTab(second.chrome, { title: OFFER_TITLE }, LOAD_TIMEOUT_MS)
      check(`with its files gone from IPFS, the tab shows the page that offers the server (${JSON.stringify(offered.info)})`, offered.ok)
      const offerView = findViewShowing(app, second.chrome, 'https://kept.eth/more.html')
      const button = offerView?.locator('#load-through-http')
      const label = await button?.textContent({ timeout: 10_000 }).catch(() => null)
      const text = offerView === undefined ? '' : await evaluateRetrying(offerView, () => document.body.innerText)
      check(`it offers "${ROW_WORDS.http.offer}" and says the site keeps data (${String(label)}; ${text.slice(0, 300).replaceAll('\n', ' | ')})`, label === ROW_WORDS.http.offer && text.includes('keeps data in this browser'))
      await second.chrome.waitForTimeout(ABSENCE_SETTLE_MS)
      check(`the server was asked nothing (${JSON.stringify(keptServer.requests.map((request) => request.path))})`, keptServer.requests.length === 0)

      await button?.click({ timeout: 5_000 }).catch(() => {})
      const pressed = await waitForTab(second.chrome, { title: 'kept more from http' }, LOAD_TIMEOUT_MS)
      check(`pressing the offer loads the server's page (${JSON.stringify(pressed.info)})`, pressed.ok && keptServer.requests.length > 0)

      await clickAddressBarRetrying(second.chrome, 'fresh.eth')
      const loaded = await waitForTab(second.chrome, { title: 'fresh from http' }, LOAD_TIMEOUT_MS)
      check(`fresh.eth, which keeps nothing, loads from its server with no offer (${JSON.stringify(loaded.info)})`, loaded.ok)
    } finally {
      if (app !== undefined) await closeElectronApp(app)
      await Promise.all([keptServer.close(), freshServer.close()])
      await gateway.close().catch(() => {})
    }
  })
}, TEST_TIMEOUT_MS)
