// A .eth name that keeps data in this browser is offered its plain-HTTP server, not loaded from it, when its content files cannot be had: the
// origin's storage is the same whichever record loaded the name, and a page anyone on the network can change would read it.
//   - `kept.eth` loads from its published content and writes to its local storage; on the next run its owner has removed the contenthash and only the
//     http record is left, and with the HTTP row On the tab shows the page that offers the server, the server is asked nothing, and
//     pressing the offer loads the server's page;
//   - `fresh.eth`, never opened, has the same records and keeps nothing: it loads from the HTTP server with no offer.
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ElectronApplication } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { DEFAULT_LOAD_ORDER, ROW_WORDS, encodeLoadOrder, setMode } from '../../src/protocols/resolution/load-order.js'
import { assertNoElectronSurvivors, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { ABSENCE_SETTLE_MS, evaluateRetrying, findChrome, findViewShowing, waitFor, waitForTab } from '../support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, runPhase } from '../support/e2e-helpers.js'
import { launchPhase, profileOf, startRig } from './app-update-support.js'
import { pageValue } from './first-visit-support.js'
import { startRecordServer } from './record-server-support.js'
import { tracing } from './reask-support.js'

const LOAD_TIMEOUT_MS = 60_000
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 2 + DEFAULT_ACTION_TIMEOUT_MS * 16 + APP_CLOSE_RACE_MS * 2 + LOAD_TIMEOUT_MS * 6
const OFFER_TITLE = 'Cannot check this site right now'

const page = (title: string): string => `<!doctype html><meta charset="utf-8"><title>${title}</title><body>${title}</body>`

/** The files of a site as its owner publishes them: a page that writes to its local storage and says it ran. */
const publishedSite = (title: string): Record<string, string> => ({
  'index.html': `<!doctype html><meta charset="utf-8"><title>${title}</title><body>${title}<script src="app.js"></script></body>`,
  'app.js': 'localStorage.setItem("seen", "yes"); document.body.dataset.ran = "published"'
})

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

it('[app:plain-http-offered-for-a-site-that-keeps-data] offers the plain-HTTP server of a site that keeps data, fetches nothing from it first, and loads a site that keeps nothing', async () => {
  await runPhase('eth-plain-http-site-data', async (record) => {
    const check = tracing(record)
    const rig = await startRig({ kept: publishedSite('kept from its content'), fresh: publishedSite('fresh from its content') }, {})
    const keptServer = await startRecordServer({ files: { '/': page('kept from http'), '/more.html': page('kept more from http') } })
    const freshServer = await startRecordServer({ files: { '/': page('fresh from http') } })
    const names = {
      'kept.eth': { contenthash: 'kept', 'content.http': keptServer.url },
      'fresh.eth': { contenthash: 'fresh', 'content.http': freshServer.url }
    }
    /** The names once their owners have removed the content record. */
    const httpOnly = { 'kept.eth': { 'content.http': keptServer.url }, 'fresh.eth': { 'content.http': freshServer.url } }
    const order = encodeLoadOrder(setMode(DEFAULT_LOAD_ORDER, 'http', 'on'))
    let app: ElectronApplication | undefined
    const launch = async (phaseNames: Record<string, Record<string, string>>, reuse?: string): Promise<{ app: ElectronApplication, chrome: ReturnType<typeof findChrome> }> => {
      const started = await launchPhase(rig, {
        names: phaseNames,
        ...(reuse === undefined ? {} : { reuse }),
        seed: async (profile: string) => {
          const file = join(profile, 'settings.json')
          const settings = JSON.parse(await readFile(file, 'utf8')) as { version: number, values: Record<string, unknown> }
          await writeFile(file, JSON.stringify({ ...settings, values: { ...settings.values, 'web3.loadOrder': order } }))
        },
        env: { ORIVON_TEST_RECORD_URLS_ON_LOOPBACK: '1', ORIVON_TEST_BACKGROUND_PIN_DELAY_MS: '600000' }
      })
      return { app: started, chrome: findChrome(started) }
    }
    try {
      const first = await launch(names)
      app = first.app
      const userData = profileOf(app)
      await clickAddressBarRetrying(first.chrome, 'kept.eth')
      check('kept.eth loads from its content', (await waitForTab(first.chrome, { title: 'kept from its content' }, LOAD_TIMEOUT_MS)).ok)
      check('and its page wrote to local storage', await waitFor(async () => await pageValue(app as ElectronApplication, 'https://kept.eth/', 'localStorage.getItem("seen")') === 'yes', 20_000))
      await closeElectronApp(app, APP_CLOSE_RACE_MS, { keepProfile: true })

      const second = await launch(httpOnly, userData)
      app = second.app
      // A page the first run never opened, since the one it did is in the browser's own cache and is not asked of the verifier again.
      await clickAddressBarRetrying(second.chrome, 'kept.eth/more.html')
      const offered = await waitForTab(second.chrome, { title: OFFER_TITLE }, LOAD_TIMEOUT_MS)
      check(`with only the http record left, the tab shows the page that offers the server (${JSON.stringify(offered.info)})`, offered.ok)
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
      await rig.close().catch(() => {})
    }
  })
}, TEST_TIMEOUT_MS)
