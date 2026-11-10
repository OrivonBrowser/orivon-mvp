// A site that holds a broad grant given while its files were checked is held back from a server that cannot be checked, and the
// person is asked before it loads from there. `reask.eth` loads from its owner's IPFS site first, where the person presses Grant all
// for a manifest that asks to reach any server; its content.https and content.http records name servers on this computer, with a
// log of every request that reaches them.
//   - Moved to its https row, the tab shows the holding page and the question is on screen, and the https server is asked nothing;
//   - the same for the http row of a second name, and for a site that registered a service worker while it loaded from IPFS:
//     nothing from its server reaches the page, and its question comes with the first file the worker cannot answer itself;
//   - Load from the server revokes the grants switched off and confirms the rest; Not now changes nothing and the question comes
//     back with the next page load, also after a restart;
//   - a site loaded from nothing but its server asks once more right after its first grant, and then loads.
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { partitionFor } from '../../src/broker/grants/origin-hash.js'
import { assertNoElectronSurvivors, profileDirOf, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { ABSENCE_SETTLE_MS, evaluateRetrying, findViewShowing, waitFor, waitForTab } from '../support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, runPhase } from '../support/e2e-helpers.js'
import { answerAccepting, noNativeDialogs, questionGone, readQuestion, readSwitches, stubNativeDialogs, switchRow } from '../support/question-support.js'
import { pageValue, savedGrants } from './first-visit-support.js'
import { chooseLoadFrom, heldQuestion, HOLDING_TITLE, pressHeld, runsIn, SERVER_TITLES, startReaskRig, tracing, WINDOWS_PATH_CHARS, workerCachePathChars } from './reask-support.js'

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

const onHoldingPage = async (chrome: Page): Promise<boolean> => (await waitForTab(chrome, { title: HOLDING_TITLE }, LOAD_TIMEOUT_MS)).ok
const offHoldingPage = async (chrome: Page): Promise<boolean> => await waitFor(async () => !(await chrome.evaluate(() => document.title)).includes(HOLDING_TITLE), 20_000)

it('[app:broad-grants-asked-again-on-an-unchecked-source] holds a site that holds a broad grant back from a server, on the https and the http row, and asks', async () => {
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
      if (process.platform === 'win32') {
        const chars = workerCachePathChars(userData, 'https://worker.eth')
        check(`the profile folder leaves room for a service worker's cache (${String(chars)} of the ${String(WINDOWS_PATH_CHARS)} characters Windows allows)`, chars <= WINDOWS_PATH_CHARS)
      }

      check('reask.eth loads from IPFS, and the person gave it the broad grant', await visitAndGrant(running, chrome, userData, 'reask.eth', 'reask from ipfs'))
      check('the https row is chosen for it', await chooseLoadFrom(running, chrome, 'https'))
      check('the tab shows the holding page', await onHoldingPage(chrome))
      const asked = await heldQuestion(running, 'reask.eth')
      check('and the question is on screen', asked !== undefined)
      await chrome.waitForTimeout(ABSENCE_SETTLE_MS)
      check(`the https server was asked nothing (${JSON.stringify(rig.https.requests.map((request) => request.path))})`, rig.https.requests.length === 0)
      check('and the http server was asked nothing', rig.http.requests.length === 0)
      if (asked !== undefined) await pressHeld(asked, 'Not now')

      check('plain.eth loads from IPFS, and the person gave it the broad grant', await visitAndGrant(running, chrome, userData, 'plain.eth', 'plain from ipfs'))
      check('the http row is chosen for it', await chooseLoadFrom(running, chrome, 'http'))
      check('the tab shows the holding page', await onHoldingPage(chrome))
      const askedHttp = await heldQuestion(running, 'plain.eth')
      check('and the question is on screen', askedHttp !== undefined)
      await chrome.waitForTimeout(ABSENCE_SETTLE_MS)
      check(`the plain http server was asked nothing (${JSON.stringify(rig.plain.requests.map((request) => request.path))})`, rig.plain.requests.length === 0)
      if (askedHttp !== undefined) await pressHeld(askedHttp, 'Not now')

      // A site whose service worker answers from the cache it filled while the site was checked.
      check('worker.eth loads from IPFS, and the person gave it the broad grant', await visitAndGrant(running, chrome, userData, 'worker.eth', 'worker from ipfs'))
      // The grant lets the site in as an app, which loads it again in a session of its own: the worker that answers later is the one
      // that page registers there, not the one the first load registered in the shared session.
      const workerReady = async (): Promise<boolean> => await runsIn(running, 'https://worker.eth/', partitionFor('https://worker.eth')) && await pageValue(running, 'https://worker.eth/', 'document.body.dataset.sw') === 'registered'
      check('its service worker registers in the app\'s own session', await waitFor(workerReady, 30_000))
      check('the https row is chosen for it', await chooseLoadFrom(running, chrome, 'https'))
      await chrome.waitForTimeout(ABSENCE_SETTLE_MS * 2)
      const shown = (await chrome.evaluate(() => document.title)) + ' | ' + String(await pageValue(running, 'https://worker.eth/', 'document.title'))
      check(`the page is never the server's (${shown})`, !shown.includes(SERVER_TITLES.worker))
      const view = findViewShowing(running, chrome, 'https://worker.eth/')
      check('the page the worker answered is on screen', view !== undefined)
      if (view !== undefined) {
        // A file the worker never cached: its fetch falls through to the network, where it is held.
        const uncached = await evaluateRetrying(view, async () => {
          const response = await fetch('/sw.js', { cache: 'no-store' })
          return { status: response.status, text: (await response.text()).slice(0, 600) }
        }) as { status: number, text: string }
        check(`a file the worker never cached is the holding page, not the server's (${uncached.status})`, uncached.status === 503 && uncached.text.includes(HOLDING_TITLE))
      }
      check('the question comes with it', await heldQuestion(running, 'worker.eth') !== undefined)
      check(`the worker's https server was asked nothing (${JSON.stringify(rig.worker.requests.map((request) => request.path))})`, rig.worker.requests.length === 0)
      check('no native dialog was asked', (await noNativeDialogs(running)).length === 0)
    } finally {
      if (app !== undefined) await closeElectronApp(app)
      await rig.close()
    }
  })
}, TEST_TIMEOUT_MS)

it('[app:broad-grants-asked-again-on-an-unchecked-source] Load revokes what was switched off and confirms the rest, Not now changes nothing, and the question comes back', async () => {
  await runPhase('eth-unchecked-source-answers', async (record) => {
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
      const question = await heldQuestion(running, 'reask.eth')
      check('the question is on screen', question !== undefined)
      if (question !== undefined) {
        const said = await readQuestion(question)
        check(`it names the server (${JSON.stringify(said.message)})`, said.message.includes(new URL(rig.https.url).host))
        check(`it offers one switch, on, and the two answers (${JSON.stringify(said.choices)}, ${JSON.stringify(said.buttons)})`, said.choices.length === 1 && said.buttons.join('|') === 'Not now|Load from the server' && (await readSwitches(question)).every((row) => row.on))
        await question.waitForSelector('.q:not(.arming)')
        await switchRow(question, '0', false)
        await pressHeld(question, 'Load from the server')
      }
      check('the grant that was switched off is gone', await waitFor(() => !savedGrants(userData, 'https://reask.eth').includes('tcp.connect'), 20_000))
      check('the holding page is gone', await offHoldingPage(chrome))
      await clickAddressBarRetrying(chrome, 'reask.eth')
      await chrome.waitForTimeout(ABSENCE_SETTLE_MS * 2)
      check('a further load of the site asks nothing', await heldQuestion(running, 'reask.eth', ABSENCE_SETTLE_MS) === undefined)

      check('plain.eth loads from IPFS, and the person gave it the broad grant', await visitAndGrant(running, chrome, userData, 'plain.eth', 'plain from ipfs'))
      check('the http row is chosen for it', await chooseLoadFrom(running, chrome, 'http'))
      const plain = await heldQuestion(running, 'plain.eth')
      check('its question is on screen', plain !== undefined)
      if (plain !== undefined) {
        check('it says the server answers over plain HTTP', (await readQuestion(plain)).message.includes('plain HTTP'))
        await pressHeld(plain, 'Not now')
      }
      check('the holding page stays', await onHoldingPage(chrome))
      check('Not now asked nothing more', await waitFor(async () => await questionGone(running), 20_000))
      check(`the plain server was asked nothing (${JSON.stringify(rig.plain.requests.map((request) => request.path))})`, rig.plain.requests.length === 0)
      check('the grant is still saved', savedGrants(userData, 'https://plain.eth').includes('tcp.connect'))

      await clickAddressBarRetrying(chrome, 'plain.eth')
      const again = await heldQuestion(running, 'plain.eth')
      check('opening the site again asks again', again !== undefined)
      if (again !== undefined) await pressHeld(again, 'Load from the server')
      check('the holding page is gone', await offHoldingPage(chrome))
      check('the grant that was kept is still saved', savedGrants(userData, 'https://plain.eth').includes('tcp.connect'))
      await clickAddressBarRetrying(chrome, 'plain.eth')
      await chrome.waitForTimeout(ABSENCE_SETTLE_MS * 2)
      check('a further load of the site asks nothing', await heldQuestion(running, 'plain.eth', ABSENCE_SETTLE_MS) === undefined)
    } finally {
      if (app !== undefined) await closeElectronApp(app)
      await rig.close()
    }
  })
}, TEST_TIMEOUT_MS)

it('holds a site again after a restart when the person said Not now, and asks once more', async () => {
  await runPhase('eth-unchecked-source-restart', async (record) => {
    const check = tracing(record)
    const rig = await startReaskRig()
    let app: ElectronApplication | undefined
    try {
      const first = await rig.launch()
      app = first.app
      await stubNativeDialogs(app)
      const userData = profileDirOf(app) as string
      check('reask.eth loads from IPFS, and the person gave it the broad grant', await visitAndGrant(app, first.chrome, userData, 'reask.eth', 'reask from ipfs'))
      check('the https row is chosen for it', await chooseLoadFrom(app, first.chrome, 'https'))
      const asked = await heldQuestion(app, 'reask.eth')
      check('the question is on screen', asked !== undefined)
      if (asked !== undefined) await pressHeld(asked, 'Not now')
      check('the holding page shows', await onHoldingPage(first.chrome))
      await closeElectronApp(app, APP_CLOSE_RACE_MS, { keepProfile: true })

      const second = await rig.launch({ reuse: userData })
      app = second.app
      await stubNativeDialogs(app)
      await clickAddressBarRetrying(second.chrome, 'reask.eth')
      const question = await heldQuestion(app, 'reask.eth')
      check('the restarted browser asks again', question !== undefined)
      check('the holding page shows', await onHoldingPage(second.chrome))
      check('the server was asked nothing', rig.https.requests.length === 0)
      if (question !== undefined) await pressHeld(question, 'Load from the server')
      check('the holding page is gone', await offHoldingPage(second.chrome))
      check('the grant is still saved', savedGrants(userData, 'https://reask.eth').includes('tcp.connect'))
    } finally {
      if (app !== undefined) await closeElectronApp(app)
      await rig.close()
    }
  })
}, TEST_TIMEOUT_MS)

it('asks once more right after the first grant of a site that loads from nothing but its server, and then loads it', async () => {
  await runPhase('eth-unchecked-source-first-visit-from-server', async (record) => {
    const check = tracing(record)
    const rig = await startReaskRig()
    let app: ElectronApplication | undefined
    try {
      const started = await rig.launch()
      app = started.app
      const running = app
      await stubNativeDialogs(running)
      const userData = profileDirOf(running) as string
      await clickAddressBarRetrying(started.chrome, 'hosted.eth')
      await answerAccepting(running)
      check('the grant is saved', await waitFor(() => savedGrants(userData, 'https://hosted.eth').includes('tcp.connect'), 20_000))
      const question = await heldQuestion(running, 'hosted.eth')
      check('the grant given while the server was the source is asked about once more', question !== undefined)
      if (question !== undefined) await pressHeld(question, 'Load from the server')
      const shown = await waitForTab(started.chrome, { title: SERVER_TITLES.hosted }, LOAD_TIMEOUT_MS)
      check(`the page is the server's (${JSON.stringify(shown.info)})`, shown.ok)
      check('the grant is still saved', savedGrants(userData, 'https://hosted.eth').includes('tcp.connect'))
      await clickAddressBarRetrying(started.chrome, 'hosted.eth')
      check('a further load is the server\'s and asks nothing', (await waitForTab(started.chrome, { title: SERVER_TITLES.hosted }, LOAD_TIMEOUT_MS)).ok && await heldQuestion(running, 'hosted.eth', ABSENCE_SETTLE_MS) === undefined)
    } finally {
      if (app !== undefined) await closeElectronApp(app)
      await rig.close()
    }
  })
}, TEST_TIMEOUT_MS)
