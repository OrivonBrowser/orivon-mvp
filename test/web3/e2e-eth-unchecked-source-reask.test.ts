// A site that holds a broad grant given while its files were checked is held back from a server that cannot be checked. `reask.eth`
// loads from its owner's IPFS site first, where the person presses Grant all for a manifest that asks to reach any server; its
// content.https and content.http records name servers on this computer, with a log of every request that reaches them.
//   - Moved to its https row, the tab shows the holding page and the https server is asked nothing;
//   - the same for the http row of a second name that holds a broad grant;
//   - and for a site that registered a service worker while it loaded from IPFS: nothing from its server reaches the page.
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { assertNoElectronSurvivors, profileDirOf, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { ABSENCE_SETTLE_MS, evaluateRetrying, findViewShowing, waitFor, waitForTab } from '../support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, runPhase } from '../support/e2e-helpers.js'
import { answerAccepting, stubNativeDialogs } from '../support/question-support.js'
import { pageValue, savedGrants } from './first-visit-support.js'
import { chooseLoadFrom, HOLDING_TITLE, SERVER_TITLES, startReaskRig, tracing } from './reask-support.js'

const LOAD_TIMEOUT_MS = 60_000
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 2 + DEFAULT_ACTION_TIMEOUT_MS * 24 + APP_CLOSE_RACE_MS * 2 + LOAD_TIMEOUT_MS * 8

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** Opens `name`, answers the first visit with Grant all and waits for the site's own page and for the grant to be saved. */
async function visitAndGrant (app: ElectronApplication, chrome: Page, userData: string, name: string, title: string): Promise<boolean> {
  await clickAddressBarRetrying(chrome, name)
  await answerAccepting(app)
  const loaded = (await waitForTab(chrome, { title }, LOAD_TIMEOUT_MS)).ok
  return loaded && await waitFor(() => savedGrants(userData, `https://${name}`).includes('tcp.connect'), 20_000)
}

it('[app:broad-grants-asked-again-on-an-unchecked-source] holds a site that holds a broad grant back from a server, on the https and the http row', async () => {
  await runPhase('eth-unchecked-source-hold', async (record) => {
    const check = tracing(record)
    const rig = await startReaskRig()
    let app: ElectronApplication | undefined
    try {
      const started = await rig.launch({ httpRowOn: true })
      app = started.app
      const running = app
      const { chrome } = started
      await stubNativeDialogs(running)
      const userData = profileDirOf(running) as string

      check('reask.eth loads from IPFS, and the person gave it the broad grant', await visitAndGrant(running, chrome, userData, 'reask.eth', 'reask from ipfs'))
      check('the https row is chosen for it', await chooseLoadFrom(running, chrome, 'https'))
      check('the tab shows the holding page', (await waitForTab(chrome, { title: HOLDING_TITLE }, LOAD_TIMEOUT_MS)).ok)
      await chrome.waitForTimeout(ABSENCE_SETTLE_MS)
      check(`the https server was asked nothing (${JSON.stringify(rig.https.requests.map((request) => request.path))})`, rig.https.requests.length === 0)
      check('and the http server was asked nothing', rig.http.requests.length === 0)

      check('plain.eth loads from IPFS, and the person gave it the broad grant', await visitAndGrant(running, chrome, userData, 'plain.eth', 'plain from ipfs'))
      check('the http row is chosen for it', await chooseLoadFrom(running, chrome, 'http'))
      check('the tab shows the holding page', (await waitForTab(chrome, { title: HOLDING_TITLE }, LOAD_TIMEOUT_MS)).ok)
      await chrome.waitForTimeout(ABSENCE_SETTLE_MS)
      check(`the plain http server was asked nothing (${JSON.stringify(rig.plain.requests.map((request) => request.path))})`, rig.plain.requests.length === 0)

      // A site whose service worker answers from the cache it filled while the site was checked.
      check('worker.eth loads from IPFS, and the person gave it the broad grant', await visitAndGrant(running, chrome, userData, 'worker.eth', 'worker from ipfs'))
      check('its service worker registers', await waitFor(async () => await pageValue(running, 'https://worker.eth/', 'document.body.dataset.sw') === 'registered', 30_000))
      check('the https row is chosen for it', await chooseLoadFrom(running, chrome, 'https'))
      await chrome.waitForTimeout(ABSENCE_SETTLE_MS * 2)
      const shown = (await chrome.evaluate(() => document.title)) + ' | ' + String(await pageValue(running, 'https://worker.eth/', 'document.title'))
      check(`the page is never the server's (${shown})`, !shown.includes(SERVER_TITLES.worker))
      const view = findViewShowing(running, chrome, 'https://worker.eth/')
      if (view !== undefined) {
        const uncached = await evaluateRetrying(view, async () => {
          const response = await fetch('/not-cached.js', { cache: 'no-store' })
          return { status: response.status, text: (await response.text()).slice(0, 400) }
        }) as { status: number, text: string }
        check(`a file the worker never cached is the holding page, not the server's (${uncached.status})`, uncached.status === 503 && uncached.text.includes(HOLDING_TITLE))
      }
      check(`the worker's https server was asked nothing (${JSON.stringify(rig.worker.requests.map((request) => request.path))})`, rig.worker.requests.length === 0)
    } finally {
      if (app !== undefined) await closeElectronApp(app)
      await rig.close()
    }
  })
}, TEST_TIMEOUT_MS)
