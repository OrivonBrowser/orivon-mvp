// Whether the browser ever restores a document of an installed site when a tab goes Back (its back-forward cache), and what it
// tells the page when it does. Build A is installed at a `.eth` name; a tab goes from its first page to a second page of it and Back,
// ten times, as a person does with the shell's own Back button. Each time the first page's document is compared with the one it was
// before it left (its own id), and the `pageshow` event it got and the type of the navigation it came from are read. One case has
// pages no service worker answers, and one has pages the site's worker answers. The response headers of the first page are read once.
//
// Under the driver a service worker that answers pages can stay parked before it loads its script, and the tab it answers then waits
// on the loading screen for as long as the browser runs (test/README.md section A driven launch holds service workers). So every launch
// here asks for the worker watcher with `resumeWorkers: true`.
import { afterAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { findChrome, waitForTab } from '../support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, runPhase, shownOnIpfs } from '../support/e2e-helpers.js'
import { answerAccepting, stubNativeDialogs } from '../support/question-support.js'
import { historyApp } from '../apps/app-update/history-site.mjs'
import { eventually, launchPhase, pinOf, runsAsApp, startRig } from './app-update-support.js'
import { readAt } from './app-update-worker-support.js'
import { assignAt, documentHeaders, historiesNow, pressBack, shownAt } from './app-update-history-support.js'

const ORIGIN = 'https://app.eth'
const ADDRESS = `${ORIGIN}/`
const SECOND = `${ORIGIN}/second.html`
const SHOWN = shownOnIpfs(ADDRESS)
const ROUNDS = 10
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 2 + DEFAULT_ACTION_TIMEOUT_MS * 12 + APP_CLOSE_RACE_MS + 60_000 * ROUNDS + 240_000

const CASES = [
  { label: 'B1n', worker: false },
  { label: 'B1w', worker: true }
] as const

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

async function proveCase ({ label, worker }: (typeof CASES)[number]): Promise<void> {
  await runPhase(`eth-app-update-history-${label}`, async (check) => {
    const rig = await startRig({ a: historyApp({ version: '1.0.0', build: 'A', worker, net: true }) }, { a: 3 })
    const rootA = rig.gateway.roots['a']!
    try {
      const app = await launchPhase(rig, { names: { 'app.eth': 'a' }, resumeWorkers: true })
      try {
        await stubNativeDialogs(app)
        const chrome = findChrome(app)
        await clickAddressBarRetrying(chrome, ADDRESS)
        await answerAccepting(app)
        check('build A loads', (await waitForTab(chrome, { address: SHOWN, title: 'update fixture A' })).ok)
        check('the tab reloaded as the app', await eventually(async () => await runsAsApp(app, ADDRESS), 30_000))
        check('the first visit pinned build A', await eventually(() => pinOf(app, ORIGIN)?.content?.cid === rootA, 25_000))
        if (worker) {
          const controlled = async (): Promise<boolean> => (await readAt(app, ADDRESS))?.controlled === true
          check('the worker controls the page', await eventually(controlled, 40_000))
        }
        console.log(`${label} headers of the first page: ${await documentHeaders(app, ADDRESS)}`)

        for (let round = 1; round <= ROUNDS; round += 1) {
          const left = await eventually(async () => (await shownAt(app, ADDRESS, '/')) !== null, 30_000) ? await shownAt(app, ADDRESS, '/') : null
          await assignAt(app, ADDRESS, '/second.html')
          const onSecond = await eventually(async () => (await shownAt(app, SECOND, '/second.html')) !== null, 30_000)
          await pressBack(app)
          // Shown again: the second page's own event and the first page's, whichever document the first page is.
          const back = await eventually(async () => ((await shownAt(app, ADDRESS, '/'))?.count ?? 0) >= (left?.count ?? Number.POSITIVE_INFINITY) + 2, 30_000)
          const now = await shownAt(app, ADDRESS, '/')
          const same = left !== null && now !== null && left.doc === now.doc
          console.log(`${label} round ${String(round)}: second page ${onSecond ? 'shown' : 'NOT shown'}, back ${back ? 'shown' : 'NOT shown'}; first page's document ${now === null ? 'unread' : same ? 'the SAME one' : 'a new one'}; pageshow persisted=${String(now?.last?.persisted)} page=${String(now?.last?.page)} type=${String(now?.last?.type)}; entry type=${String(now?.entry.type)} delivery=${String(now?.entry.delivery)}; controlled=${String(now?.controlled)}`)
          const read = left !== null && now !== null && onSecond && back
          check(`${label} round ${String(round)}: the first page was read before it left and after Back`, read)
          // Back makes a new document each time: a page kept from before an update and restored would show the earlier build to a page that holds the new build's grants.
          if (read) check(`${label} round ${String(round)}: Back made a new document and no page was restored from the back-forward cache`, !same && now.last?.persisted === false)
          if (!read) {
            // The tab did not come back to the page: what it holds is the line to read, and more rounds would say nothing more.
            console.log(`${label} round ${String(round)} stopped: ${await historiesNow(app)}`)
            break
          }
        }
      } finally {
        await closeElectronApp(app)
      }
    } finally {
      await rig.close()
    }
  })
}

it('[app:going-back-in-an-installed-app-shows-a-new-document] B1n: a tab goes to a second page of an installed site and Back, ten times, with no worker', async () => { await proveCase(CASES[0]) }, TEST_TIMEOUT_MS)
it('[app:going-back-in-an-installed-app-shows-a-new-document] B1w: a tab goes to a second page of an installed site and Back, ten times, with the site\'s worker answering', async () => { await proveCase(CASES[1]) }, TEST_TIMEOUT_MS)
