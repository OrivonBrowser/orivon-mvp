// An allowed app keeps its service workers when the person changes the source its site loads from, because only a script the
// shell served can be registered where it runs. The shell also serves a script a server answered once the person has said yes
// to loading the site from that server, and a worker made of that script must not outlive the choice: it would answer the
// site's pages, from its own cache, after the person went back to a source that is checked.
// `swap.eth` loads from IPFS, where the person gives it the broad grant and where it registers no worker; its content.https
// record names a server whose page registers a worker of its own.
//   - The person moves it to the server and presses Load from the server;
//   - the person then moves it back to IPFS: the tab shows the IPFS page, no worker is left at the origin, and the server is
//     asked nothing more.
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

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** How many service workers the newest page at `url` finds registered for its origin; null until a page answers. */
async function registrations (app: ElectronApplication, url: string): Promise<number | null> {
  const count = await pageValue(app, url, 'navigator.serviceWorker.getRegistrations().then((found) => found.length)')
  return typeof count === 'number' ? count : null
}

it('[app:allowed-app-worker-from-unchecked-source-never-outlives-the-choice] leaves no service worker behind when the person moves an allowed app from a server back to a checked source', async () => {
  await runPhase('allowed-app-worker-unchecked-source', async (record) => {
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

      check('swap.eth loads from its published copy, and the person gave it the broad grant', await visitAndGrant(running, chrome, userData, 'swap.eth', PUBLISHED_TITLES.swap))
      check('it runs in the session websites run in, as an app', await waitFor(async () => await runsWhereWebsitesRun(running, 'https://swap.eth/') && await pageValue(running, 'https://swap.eth/', 'typeof window.orivon === "object"') === true, 30_000))
      check('the https row is chosen for it', await chooseLoadFrom(running, chrome, 'https'))
      check('the tab shows the holding page', await onHoldingPage(chrome))
      const asked = await heldQuestion(running, 'swap.eth')
      check('and the question is on screen', asked !== undefined)
      check(`the server was asked nothing yet (${JSON.stringify(rig.swap.requests.map((request) => request.path))})`, rig.swap.requests.length === 0)
      if (asked !== undefined) await pressHeld(asked, 'Load from the server')
      check('the holding page is gone', await offHoldingPage(chrome))
      check('the tab shows the server\'s page', (await waitForTab(chrome, { title: SERVER_TITLES.swap }, LOAD_TIMEOUT_MS)).ok)
      // Whether the page registered its worker is the shell's to decide: the checks below hold for either answer, and name the one that was given.
      const registered = await waitFor(async () => {
        const note = await pageValue(running, 'https://swap.eth/', 'document.body.dataset.sw ?? null')
        return typeof note === 'string'
      }, 30_000)
      const note = registered ? await pageValue(running, 'https://swap.eth/', 'document.body.dataset.sw ?? null') : null
      console.log(`[note] the page's own worker registration ended as ${JSON.stringify(note)}; the server was asked ${JSON.stringify(rig.swap.requests.map((request) => request.path))}`)

      const askedBefore = rig.swap.requests.length
      check('the person moves the site back to a checked source', await chooseLoadFrom(running, chrome, IPFS_GATEWAYS))
      check('the tab shows the page its published copy gave', (await waitForTab(chrome, { title: PUBLISHED_TITLES.swap }, LOAD_TIMEOUT_MS)).ok)
      await chrome.waitForTimeout(ABSENCE_SETTLE_MS)
      const shown = (await chrome.evaluate(() => document.title)) + ' | ' + String(await pageValue(running, 'https://swap.eth/', 'document.title'))
      check(`the page is never the server's (${shown})`, !shown.includes(SERVER_TITLES.swap))
      check('no service worker is left at the origin', await waitFor(async () => await registrations(running, 'https://swap.eth/') === 0, 20_000))
      check(`the server was asked nothing after the move (${JSON.stringify(rig.swap.requests.slice(askedBefore).map((request) => request.path))})`, rig.swap.requests.length === askedBefore)
      check('no native dialog was asked', (await noNativeDialogs(running)).length === 0)
    } finally {
      if (app !== undefined) await closeElectronApp(app)
      await rig.close()
    }
  })
}, TEST_TIMEOUT_MS)
