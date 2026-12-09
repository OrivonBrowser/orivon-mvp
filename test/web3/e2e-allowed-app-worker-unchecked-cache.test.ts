// An allowed app keeps its service workers when the person changes the source its site loads from, because only a script the
// shell served can be registered where it runs. A worker registered while the site was checked can still fetch from the server
// once the person has said yes to loading the site from it, and a worker that keeps what it fetches (a progressive web app does)
// then holds the server's page in its cache. That page must not answer the site after the person goes back to a source that is
// checked: it would be shown under the app's grants while the person believes the site is checked again.
// `cache.eth` loads from IPFS, where the person gives it the broad grant and where its page registers such a worker; its
// content.https record names a server whose page is another one.
//   - The person moves it to the server: nothing of the server's has been answered yet, so the worker stays;
//   - the person presses Load from the server: the tab shows the server's page, and the worker kept it;
//   - the person then moves it back to IPFS: the tab shows the IPFS page, no cache holds the server's, the server is asked
//     nothing more, and the app's page registers its worker again.
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication } from 'playwright'
import { assertNoElectronSurvivors, profileDirOf, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { ABSENCE_SETTLE_MS, waitFor, waitForTab } from '../support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, closeElectronApp, runPhase } from '../support/e2e-helpers.js'
import { noNativeDialogs, stubNativeDialogs } from '../support/question-support.js'
import { pageValue } from './first-visit-support.js'
import { chooseLoadFrom, heldQuestion, LOAD_TIMEOUT_MS, offHoldingPage, onHoldingPage, pressHeld, PUBLISHED_TITLES, runsWhereWebsitesRun, SERVER_TITLES, startReaskRig, tracing, visitAndGrant } from './reask-support.js'
import { GATEWAYS_ROW_ID as IPFS_GATEWAYS } from '../../src/packages/ipfs/integration/tests/ipfs-rows.test-helpers.js'

const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 2 + DEFAULT_ACTION_TIMEOUT_MS * 24 + APP_CLOSE_RACE_MS + LOAD_TIMEOUT_MS * 8
const ORIGIN = 'https://cache.eth/'

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** How many service workers the newest page at `ORIGIN` finds registered for its origin; null until a page answers. */
async function registrations (app: ElectronApplication): Promise<number | null> {
  const count = await pageValue(app, ORIGIN, 'navigator.serviceWorker.getRegistrations().then((found) => found.length)')
  return typeof count === 'number' ? count : null
}

/** How many responses in the caches of the newest page at `ORIGIN` are the server's page; null until a page answers. */
async function serverCopies (app: ElectronApplication): Promise<number | null> {
  const count = await pageValue(app, ORIGIN, `(async () => {
    let found = 0
    for (const name of await caches.keys()) {
      const cache = await caches.open(name)
      for (const request of await cache.keys()) {
        const response = await cache.match(request)
        if (response !== undefined && (await response.text()).includes(${JSON.stringify(SERVER_TITLES.cache)})) found++
      }
    }
    return found
  })()`)
  return typeof count === 'number' ? count : null
}

it('[app:allowed-app-worker-cache-from-unchecked-source-never-answers-after-the-move] answers from no cache of the server\'s page when the person moves an allowed app back to a checked source', async () => {
  await runPhase('allowed-app-worker-unchecked-cache', async (record) => {
    const check = tracing(record)
    const rig = await startReaskRig()
    let app: ElectronApplication | undefined
    try {
      const started = await rig.launch()
      app = started.app
      const running = app
      const { chrome } = started
      await stubNativeDialogs(running)
      const userData = profileDirOf(running) as string

      check('cache.eth loads from its published copy, and the person gave it the broad grant', await visitAndGrant(running, chrome, userData, 'cache.eth', PUBLISHED_TITLES.cache))
      const workerReady = async (): Promise<boolean> => await runsWhereWebsitesRun(running, ORIGIN) && await pageValue(running, ORIGIN, 'typeof window.orivon === "object" && document.body.dataset.sw === "registered"') === true
      check('its caching worker registers on the app\'s own page, in the session websites run in', await waitFor(workerReady, 30_000))
      check('the https row is chosen for it', await chooseLoadFrom(running, chrome, 'https'))
      check('the tab shows the holding page', await onHoldingPage(chrome))
      check('the worker is still registered: nothing of the server\'s was answered yet', await registrations(running) === 1)
      const asked = await heldQuestion(running, 'cache.eth')
      check('and the question is on screen', asked !== undefined)
      check(`the server was asked nothing yet (${JSON.stringify(rig.cache.requests.map((request) => request.path))})`, rig.cache.requests.length === 0)
      if (asked !== undefined) await pressHeld(asked, 'Load from the server')
      check('the holding page is gone', await offHoldingPage(chrome))
      check('the tab shows the server\'s page', (await waitForTab(chrome, { title: SERVER_TITLES.cache }, LOAD_TIMEOUT_MS)).ok)
      check('the worker kept a copy of it', await waitFor(async () => (await serverCopies(running) ?? 0) > 0, 20_000))
      console.log(`[note] the server was asked ${JSON.stringify(rig.cache.requests.map((request) => request.path))}`)

      const askedBefore = rig.cache.requests.length
      check('the person moves the site back to a checked source', await chooseLoadFrom(running, chrome, IPFS_GATEWAYS))
      check('the tab shows the page its published copy gave', (await waitForTab(chrome, { title: PUBLISHED_TITLES.cache }, LOAD_TIMEOUT_MS)).ok)
      check('the page registers its worker again', await waitFor(async () => await pageValue(running, ORIGIN, 'document.body.dataset.sw ?? null') === 'registered' && await registrations(running) === 1, 30_000))
      await chrome.waitForTimeout(ABSENCE_SETTLE_MS)
      const shown = (await chrome.evaluate(() => document.title)) + ' | ' + String(await pageValue(running, ORIGIN, 'document.title'))
      check(`the page is never the server's (${shown})`, !shown.includes(SERVER_TITLES.cache))
      check('no cache of the origin holds the server\'s page', await waitFor(async () => await serverCopies(running) === 0, 20_000))
      check(`the server was asked nothing after the move (${JSON.stringify(rig.cache.requests.slice(askedBefore).map((request) => request.path))})`, rig.cache.requests.length === askedBefore)
      check('no native dialog was asked', (await noNativeDialogs(running)).length === 0)
    } finally {
      if (app !== undefined) await closeElectronApp(app)
      await rig.close()
    }
  })
}, TEST_TIMEOUT_MS)
