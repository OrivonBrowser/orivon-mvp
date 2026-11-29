// What an installed site's own service worker runs and answers once the site's name has moved to another build and the
// person has said Yes. Build A is installed at a `.eth` name and its worker controls the page; the name moves to build B;
// Yes pins B. Each kind of worker is read at six moments: once installed, with the question open, right after Yes, after
// one more reload, in a new tab at the same address, and after the browser is closed and started again. A reading is the
// page's build, the build its script ran, the build the controlling worker answers, the caches and the build each holds, the
// workers behind it, what the page's grants call said, the pin's version, the shell's mark that it cleared a website's
// workers, and the session the tab runs in. Each is held until it has stopped changing, so a worker's update has arrived,
// and is printed one line per case and moment, which is the table; the spec asserts the line it measured.
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication } from 'playwright'
import { assertNoElectronSurvivors, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { findChrome, waitForTab } from '../support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, runPhase, shownOnIpfs } from '../support/e2e-helpers.js'
import { answerAccepting, answerQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { WORKER_KINDS, workerApp } from '../apps/app-update/worker-site.mjs'
import { eventually, launchPhase, markDocuments, marksAt, openTab, pinOf, profileOf, runsAsApp, startRig } from './app-update-support.js'
import type { Rig } from './app-update-support.js'
import { clearedMarkOf, describeReading, pagesNow, pinnedVersionOf, readAt, reloadFirstTab, sessionOf, settledReading, tabsAt } from './app-update-worker-support.js'
import { coverWords } from './first-visit-support.js'

const ORIGIN = 'https://app.eth'
const ADDRESS = `${ORIGIN}/`
const SHOWN = shownOnIpfs(ADDRESS)
const SETTLE_BUDGET_MS = 60_000
/** How long a started browser may take to show the address, for the case where it does not, and how many times a start that does not is made again on the same profile. */
const OPENS_BUDGET_MS = 90_000
const START_ATTEMPTS = 3
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 4 + DEFAULT_ACTION_TIMEOUT_MS * 12 + APP_CLOSE_RACE_MS * 3 + SETTLE_BUDGET_MS * 6 + 2 * START_ATTEMPTS * (OPENS_BUDGET_MS + 60_000) + 240_000

/** `updatesOnLoad`: the page also asks its registration to check for a new worker script on every load, rather than leaving the check to the browser. */
const CASES = [
  { label: 'W1', kind: 'takes-over', updatesOnLoad: false },
  { label: 'W2', kind: 'waits', updatesOnLoad: false },
  { label: 'W3', kind: 'same-file-cache', updatesOnLoad: false },
  { label: 'W4', kind: 'precache', updatesOnLoad: false },
  { label: 'W4u', kind: 'precache', updatesOnLoad: true }
] as const

/**
 * What each case reads at each moment, as `describeReading` writes it. A moment with two lines reads one or the other: after a
 * restart, the worker a precache tool writes is sometimes read still waiting behind the old one, with both caches held.
 */
const EXPECTED: Record<string, Record<string, string | readonly string[]>> = {
  W1: {
    installed: 'page=A ran=A worker=A caches=- held=- reg=A/-/- grants=granted:https.connect pin=1.0.0 mark=yes session=shared',
    'before-yes': 'page=A ran=A worker=A caches=- held=- reg=A/-/- grants=granted:https.connect pin=1.0.0 mark=yes session=shared',
    'after-yes': 'page=B ran=B worker=none caches=- held=- reg=A/-/- grants=granted:https.connect pin=1.0.1 mark=yes session=shared',
    'after-reload': 'page=B ran=B worker=A caches=- held=- reg=A/-/- grants=granted:https.connect pin=1.0.1 mark=yes session=shared',
    'new-tab': 'page=B ran=B worker=A caches=- held=- reg=A/-/- grants=granted:https.connect pin=1.0.1 mark=yes session=shared',
    'after-restart': 'page=B ran=B worker=B caches=- held=- reg=B/-/- grants=granted:https.connect pin=1.0.1 mark=yes session=shared'
  },
  W2: {
    installed: 'page=A ran=A worker=A caches=- held=- reg=A/-/- grants=granted:https.connect pin=1.0.0 mark=yes session=shared',
    'before-yes': 'page=A ran=A worker=A caches=- held=- reg=A/-/- grants=granted:https.connect pin=1.0.0 mark=yes session=shared',
    'after-yes': 'page=B ran=B worker=none caches=- held=- reg=A/-/- grants=granted:https.connect pin=1.0.1 mark=yes session=shared',
    'after-reload': 'page=B ran=B worker=A caches=- held=- reg=A/-/- grants=granted:https.connect pin=1.0.1 mark=yes session=shared',
    'new-tab': 'page=B ran=B worker=A caches=- held=- reg=A/-/- grants=granted:https.connect pin=1.0.1 mark=yes session=shared',
    'after-restart': 'page=B ran=B worker=A caches=- held=- reg=A/B/- grants=granted:https.connect pin=1.0.1 mark=yes session=shared'
  },
  W3: {
    installed: 'page=A ran=A worker=A caches=pages held=A reg=A/-/- grants=granted:https.connect pin=1.0.0 mark=yes session=shared',
    'before-yes': 'page=A ran=A worker=A caches=pages held=A reg=A/-/- grants=granted:https.connect pin=1.0.0 mark=yes session=shared',
    'after-yes': 'page=B ran=B worker=none caches=pages held=A reg=A/-/- grants=granted:https.connect pin=1.0.1 mark=yes session=shared',
    'after-reload': 'page=A ran=A worker=A caches=pages held=A reg=A/-/- grants=rejected:denied pin=1.0.1 mark=yes session=shared',
    'new-tab': 'page=A ran=A worker=A caches=pages held=A reg=A/-/- grants=rejected:denied pin=1.0.1 mark=yes session=shared',
    'after-restart': 'page=A ran=A worker=A caches=pages held=A reg=A/-/- grants=granted:https.connect pin=1.0.1 mark=yes session=shared'
  },
  W4: {
    installed: 'page=A ran=A worker=A caches=precache-A held=A reg=A/-/- grants=granted:https.connect pin=1.0.0 mark=yes session=shared',
    'before-yes': 'page=A ran=A worker=A caches=precache-A held=A reg=A/-/- grants=granted:https.connect pin=1.0.0 mark=yes session=shared',
    'after-yes': 'page=B ran=B worker=none caches=precache-A held=A reg=A/-/- grants=granted:https.connect pin=1.0.1 mark=yes session=shared',
    'after-reload': 'page=A ran=A worker=A caches=precache-A held=A reg=A/-/- grants=rejected:denied pin=1.0.1 mark=yes session=shared',
    'new-tab': 'page=A ran=A worker=A caches=precache-A held=A reg=A/-/- grants=rejected:denied pin=1.0.1 mark=yes session=shared',
    'after-restart': [
      'page=A ran=A worker=B caches=precache-B held=B reg=B/-/- grants=granted:https.connect pin=1.0.1 mark=yes session=shared',
      'page=A ran=A worker=A caches=precache-A,precache-B held=A,B reg=A/B/- grants=granted:https.connect pin=1.0.1 mark=yes session=shared'
    ]
  },
  W4u: {
    installed: 'page=A ran=A worker=A caches=precache-A held=A reg=A/-/- grants=granted:https.connect pin=1.0.0 mark=yes session=shared',
    'before-yes': 'page=A ran=A worker=A caches=precache-A held=A reg=A/-/- grants=granted:https.connect pin=1.0.0 mark=yes session=shared',
    'after-yes': 'page=B ran=B worker=none caches=precache-A held=A reg=A/-/- grants=granted:https.connect pin=1.0.1 mark=yes session=shared',
    'after-reload': 'page=A ran=A worker=A caches=precache-A held=A reg=A/-/- grants=rejected:denied pin=1.0.1 mark=yes session=shared',
    'new-tab': 'page=A ran=A worker=A caches=precache-A held=A reg=A/-/- grants=rejected:denied pin=1.0.1 mark=yes session=shared',
    'after-restart': 'page=A ran=A worker=B caches=precache-B held=B reg=B/-/- grants=granted:https.connect pin=1.0.1 mark=yes session=shared'
  }
}

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/**
 * Starts the browser on `profile` with the name at build B and types the address. It returns once the person is asked (when
 * `wantQuestion`) or the address is on screen. A start can stay on the loading screen with no tab at the address; it is then
 * started again on the same profile, up to `START_ATTEMPTS`, and each start says on a line what it did.
 */
async function startAtB (label: string, rig: Rig, profile: string, wantQuestion: boolean): Promise<{ app: ElectronApplication, asked: boolean, opened: boolean }> {
  for (let attempt = 1; ; attempt += 1) {
    const app = await launchPhase(rig, { names: { 'app.eth': 'b' }, reuse: profile })
    await stubNativeDialogs(app)
    await clickAddressBarRetrying(findChrome(app), ADDRESS)
    const began = Date.now()
    const asked = wantQuestion && await waitQuestion(app, 40_000).then(() => true, () => false)
    const opened = asked || await eventually(async () => await tabsAt(app, ADDRESS) > 0, OPENS_BUDGET_MS)
    const seconds = String(Math.round((Date.now() - began) / 1000))
    console.log(`${label} start ${String(attempt)}: ${asked ? 'the person was asked' : opened ? 'the address opened' : 'nothing opened'} after ${seconds} s${opened ? '' : `: ${await pagesNow(app)}`}`)
    if (opened || attempt === START_ATTEMPTS) return { app, asked, opened }
    await closeElectronApp(app, APP_CLOSE_RACE_MS, { keepProfile: true })
  }
}

for (const { label, kind, updatesOnLoad } of CASES) {
  it(`${label}: a worker that ${WORKER_KINDS[kind]}${updatesOnLoad ? ', its page checking for a new worker on every load' : ''}`, async () => {
    await runPhase(`eth-app-update-worker-${label}`, async (check) => {
      const rig = await startRig({
        a: workerApp({ kind, version: '1.0.0', build: 'A', net: true, updatesOnLoad }),
        b: workerApp({ kind, version: '1.0.1', build: 'B', net: true, domain: 'home.example', updatesOnLoad })
      }, { a: 3, b: 3 }, { b: ['app.eth'] })
      const rootA = rig.gateway.roots['a']!
      const rootB = rig.gateway.roots['b']!
      const expected = EXPECTED[label] ?? {}
      const accepts = (moment: string, line: string): boolean => [expected[moment] ?? []].flat().includes(line)
      const record = async (app: Parameters<typeof settledReading>[0], moment: string): Promise<void> => {
        const settled = await settledReading(app, ADDRESS, 8_000, SETTLE_BUDGET_MS)
        const line = describeReading(settled, { pin: pinnedVersionOf(app, ORIGIN), mark: clearedMarkOf(app, ORIGIN), session: await sessionOf(app, ADDRESS) })
        console.log(`${label} ${moment} ${line}`)
        console.log(`${label} ${moment} registration call: ${settled.reading?.registered ?? 'not ended'}`)
        check(`${label} ${moment}: ${line}`, accepts(moment, line))
      }
      try {
        // The first visit installs build A; its page registers its worker, which controls the page.
        let app = await launchPhase(rig, { names: { 'app.eth': 'a' } })
        await stubNativeDialogs(app)
        const chrome = findChrome(app)
        await clickAddressBarRetrying(chrome, ADDRESS)
        await answerAccepting(app)
        check('build A loads', (await waitForTab(chrome, { address: SHOWN, title: 'update fixture A' })).ok)
        check('the tab reloaded as the app', await eventually(async () => await runsAsApp(app, ADDRESS), 30_000))
        check('the first visit pinned build A', await eventually(() => pinOf(app, ORIGIN)?.content?.cid === rootA, 25_000))
        const controlled = async (): Promise<boolean> => (await readAt(app, ADDRESS))?.controlled === true
        let controls = await eventually(controlled, 20_000)
        if (!controls) {
          // A worker that does not claim the page that registered it controls the next load.
          await reloadFirstTab(app)
          controls = await eventually(controlled, 30_000)
        }
        check('the worker controls the page', controls)
        await record(app, 'installed')
        const profile = profileOf(app)
        await closeElectronApp(app, APP_CLOSE_RACE_MS, { keepProfile: true })

        // The name now points at build B: the app opens from what the browser holds, and the person is asked.
        const second = await startAtB(label, rig, profile, true)
        app = second.app
        if (!second.opened) {
          // Every start stayed on the loading screen: no tab ever showed the address, so there is nothing to read.
          check('every start stayed on the loading screen with no tab at the address', await tabsAt(app, ADDRESS) === 0)
          await closeElectronApp(app)
          return
        }
        check('the person is asked whether to switch', second.asked)
        if (!second.asked) {
          await record(app, 'no-question')
          await closeElectronApp(app)
          return
        }
        await record(app, 'before-yes')
        await markDocuments(app, ADDRESS)
        await answerQuestion(app, 'Yes')
        check('Yes pinned build B', await eventually(() => pinOf(app, ORIGIN)?.content?.cid === rootB, 30_000))
        check('the tab loaded a new document', await eventually(async () => (await marksAt(app, ADDRESS)).join() === 'false', 30_000))
        check('the cover is gone', await eventually(async () => await coverWords(app) === null, 20_000))
        await record(app, 'after-yes')

        await markDocuments(app, ADDRESS)
        await reloadFirstTab(app)
        check('the reload loaded a new document', await eventually(async () => (await marksAt(app, ADDRESS)).join() === 'false', 30_000))
        await record(app, 'after-reload')

        const before = await tabsAt(app, ADDRESS)
        await openTab(app, ADDRESS)
        check('a new tab shows the address', await eventually(async () => await tabsAt(app, ADDRESS) > before, 30_000))
        await record(app, 'new-tab')
        await closeElectronApp(app, APP_CLOSE_RACE_MS, { keepProfile: true })

        // The browser is started again, with the name still at build B.
        const third = await startAtB(label, rig, profile, false)
        app = third.app
        if (third.opened) await record(app, 'after-restart')
        else check('every start stayed on the loading screen with no tab at the address', await tabsAt(app, ADDRESS) === 0)
        await closeElectronApp(app)
      } finally {
        await rig.close()
      }
    })
  }, TEST_TIMEOUT_MS)
}
