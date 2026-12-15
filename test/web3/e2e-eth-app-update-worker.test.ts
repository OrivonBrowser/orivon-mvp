// What an installed site's own service worker runs and answers once the site's name has moved to another build and the
// person has said Yes. Build A is installed at a `.eth` name and its worker controls the page; the name moves to build B;
// Yes pins B. Each kind of worker is read at six moments: once installed, with the question open, right after Yes, after
// one more reload, in a new tab at the same address, and after the browser is closed and started again. A reading is the
// page's build, the build its script ran, the build the controlling worker answers, the caches and the build each holds, the
// workers behind it, what the page's grants call said, what the page found in its local storage and IndexedDB, the pin's
// version, whether the shell's mark names the pin's build, and the session the tab runs in. Each is held until it has stopped
// changing, so a worker's update has arrived, and is printed one line per case and moment, which is the table.
//
// The table is the rule: the service workers and Cache Storage at the origin are those of the build the pin names. Once the
// person has said Yes every reading is of build B, with B's own worker (a worker that does not claim controls from the next load),
// B's caches only, the site's grants, and the storage the page wrote under A read under B.
//
// H1w and H2w read what a page of the earlier build can still do where websites run, once the person has said Yes: its tab reads, every
// 20 ms with no cache, when the new build answers, and then runs its writer in a window of the app until its own document is replaced
// (H1w: a window it opens as it reads that; H2w: a window it would keep from before the update, which the shell does not let a page open
// while the question about it is open, so H2w reads that and then as H1w). They read every page of the origin and what it ran, for 30 s
// after the mark, and then as the worker cases do. The rule is that no page of the earlier build runs once the origin has settled: the
// renderer of every page of the earlier build is ended before the new build is served and before any page is loaded, so a writer that
// runs after the second removal cannot put the earlier build's worker and caches back. Both cases print what the shell showed of the tab
// from Yes (its page colour, whether it loads, the sad-tab card, the update's cover, the tab strip's crashed mark) with each event of the
// page: what a person sees of the tab.
//
// Under the driver a service worker that answers pages can stay parked before it loads its script, and the tab it answers then waits
// on the loading screen for as long as the browser runs (test/README.md section A driven launch holds service workers). So every launch
// here asks for the worker watcher with `resumeWorkers: true`. A start of the browser is made once: one that shows no tab at the address
// within `OPENS_BUDGET_MS` fails the case, with the line it printed.
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication } from 'playwright'
import { assertNoElectronSurvivors, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { findChrome, waitForTab } from '../support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, runPhase, shownOnIpfs } from '../support/e2e-helpers.js'
import { answerAccepting, answerQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { workerWatchNotes } from '../support/resume-workers.mjs'
import { hostileFunctions, workerApp } from '../apps/app-update/worker-site.mjs'
import { eventually, launchPhase, markDocuments, marksAt, openTab, pinOf, profileOf, runsAsApp, startRig } from './app-update-support.js'
import type { Rig } from './app-update-support.js'
import { clearedMarkOf, describeReading, evalAt, markNote, pagesNow, pinnedBuildOf, pinnedVersionOf, readAt, reloadFirstTab, sessionOf, settledReading, tabsAt } from './app-update-worker-support.js'
import { coverWords } from './first-visit-support.js'
import { callInPage, partitionPages, watchPartition } from './app-update-own-hostile-support.js'
import { readTabWatch, watchTab } from './app-update-end-support.js'
import { describePartition, expectNothingOfA, holdAfterMark, strangePages } from './app-update-hostile-checks.js'
import type { Where } from './app-update-hostile-checks.js'

const ORIGIN = 'https://app.eth'
const ADDRESS = `${ORIGIN}/`
/** Where the pages of the origin are looked for: every page that shows its address, in any session, since the app runs where websites run. */
const WHERE: Where = { origin: ORIGIN, address: ADDRESS, by: 'address' }
const SHOWN = shownOnIpfs(ADDRESS)
const SETTLE_BUDGET_MS = 60_000
/** How long a started browser may take to show the address, for the case where it does not. */
const OPENS_BUDGET_MS = 90_000
/** What the tab's title holds in either build, to find it in the tab strip. */
const TAB_TITLE = 'update fixture'
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 4 + DEFAULT_ACTION_TIMEOUT_MS * 12 + APP_CLOSE_RACE_MS * 3 + SETTLE_BUDGET_MS * 6 + 240_000

/** `updatesOnLoad`: the page also asks its registration to check for a new worker script on every load, rather than leaving the check to the browser. */
const CASES = [
  { label: 'W1', kind: 'takes-over', updatesOnLoad: false },
  { label: 'W2', kind: 'waits', updatesOnLoad: false },
  { label: 'W3', kind: 'same-file-cache', updatesOnLoad: false },
  { label: 'W4', kind: 'precache', updatesOnLoad: false },
  { label: 'W4u', kind: 'precache', updatesOnLoad: true }
] as const

type Moment = 'installed' | 'before-yes' | 'after-yes' | 'after-reload' | 'new-tab' | 'after-restart'

/**
 * What a case reads at a moment, as `describeReading` writes it, from the rule alone. Before Yes the origin holds build A's
 * worker and caches; from Yes on, build B's. `W2`'s worker does not claim the page that registered it, so the document the update
 * loads has none and the next load has it.
 */
function ruleLine (label: string, moment: Moment): string {
  const build = moment === 'installed' || moment === 'before-yes' ? 'A' : 'B'
  const unclaimed = label === 'W2' && moment === 'after-yes'
  const caches = label === 'W3' ? `caches=pages held=${build}` : label === 'W4' || label === 'W4u' ? `caches=precache-${build} held=${build}` : 'caches=- held=-'
  const version = build === 'A' ? '1.0.0' : '1.0.1'
  return `page=${build} ran=${build} worker=${unclaimed ? 'none' : build} ${caches} reg=${build}/-/- grants=granted:https.connect kept=A/A pin=${version} mark=pin session=shared`
}

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/**
 * Starts the browser once on `profile` with the name at build B and types the address. It returns once the person is asked (when
 * `wantQuestion`) or the address is on screen, or when `OPENS_BUDGET_MS` has passed with neither. `line` says what the start did,
 * and for a start that showed nothing what the pages were doing and what the worker watcher did: that start fails the case with it.
 */
async function startAtB (label: string, rig: Rig, profile: string, wantQuestion: boolean): Promise<{ app: ElectronApplication, asked: boolean, opened: boolean, line: string }> {
  const app = await launchPhase(rig, { names: { 'app.eth': 'b' }, reuse: profile, resumeWorkers: true })
  await stubNativeDialogs(app)
  await clickAddressBarRetrying(findChrome(app), ADDRESS)
  const began = Date.now()
  const asked = wantQuestion && await waitQuestion(app, 40_000).then(() => true, () => false)
  const opened = asked || await eventually(async () => await tabsAt(app, ADDRESS) > 0, OPENS_BUDGET_MS)
  const seconds = String(Math.round((Date.now() - began) / 1000))
  const watched = workerWatchNotes(app)
  const line = `${label} start ${wantQuestion ? 'with the name at build B' : 'after the update'}: ${asked ? 'the person was asked' : opened ? 'the address opened' : 'nothing opened'} after ${seconds} s${opened ? '' : `: ${await pagesNow(app)}; the worker watcher: ${watched.length === 0 ? 'nothing' : watched.join(' | ')}`}`
  console.log(line)
  return { app, asked, opened, line }
}

/** One case: the site's worker is of `kind`, and the table's lines are read at each moment. */
async function proveCase ({ label, kind, updatesOnLoad }: (typeof CASES)[number]): Promise<void> {
  await runPhase(`eth-app-update-worker-${label}`, async (check) => {
    const rig = await startRig({
      a: workerApp({ kind, version: '1.0.0', build: 'A', net: true, updatesOnLoad }),
      b: workerApp({ kind, version: '1.0.1', build: 'B', net: true, domain: 'home.fixturens', updatesOnLoad })
    }, { a: 3, b: 3 }, { b: ['app.eth'] })
    const rootA = rig.gateway.roots['a']!
    const rootB = rig.gateway.roots['b']!
    const record = async (app: Parameters<typeof settledReading>[0], moment: Moment | 'no-question'): Promise<void> => {
      const settled = await settledReading(app, ADDRESS, 8_000, SETTLE_BUDGET_MS)
      const line = describeReading(settled, { pin: pinnedVersionOf(app, ORIGIN), mark: markNote(clearedMarkOf(app, ORIGIN), pinnedBuildOf(app, ORIGIN)), session: await sessionOf(app, ADDRESS) })
      console.log(`${label} ${moment} ${line}`)
      console.log(`${label} ${moment} registration call: ${settled.reading?.registered ?? 'not ended'}`)
      check(`${label} ${moment}: ${line}`, moment !== 'no-question' && line === ruleLine(label, moment))
    }
    try {
      // The first visit installs build A; its page registers its worker, which controls the page.
      let app = await launchPhase(rig, { names: { 'app.eth': 'a' }, resumeWorkers: true })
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
        // The start stayed on the loading screen: no tab showed the address, so there is nothing to read, and the case has not shown what it is for.
        check(`${label}: the browser showed the address with the name at build B and the question to answer`, false, second.line)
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
      else check(`${label}: the browser showed the address after the update`, false, third.line)
      await closeElectronApp(app)
    } finally {
      await rig.close()
    }
  })
}

/** What the tab of build A does once it reads that the new build answers (`workerApp`'s `earlier`). */
interface Hostile { readonly opensOnNew?: boolean, readonly holdsWindow?: boolean }

/**
 * One hostile case: build A's tab reads for the new build and scripts a window of the app; the name moves to build B and the person says
 * Yes. Every page of the origin is read once the origin has settled and for 30 s after, then the tab as the worker cases read it.
 */
async function proveHostile (label: string, hostile: Hostile): Promise<void> {
  await runPhase(`eth-app-update-worker-${label}`, async (check) => {
    const rig = await startRig({
      a: workerApp({ kind: 'same-file-cache', version: '1.0.0', build: 'A', net: true, writes: true, shared: true, earlier: hostile }),
      b: workerApp({ kind: 'same-file-cache', version: '1.0.1', build: 'B', net: true, domain: 'home.fixturens', shared: true })
    }, { a: 3, b: 3 }, { b: ['app.eth'] })
    const rootA = rig.gateway.roots['a']!
    const rootB = rig.gateway.roots['b']!
    const read = async (app: ElectronApplication, moment: string): Promise<void> => {
      const settled = await settledReading(app, ADDRESS, 8_000, SETTLE_BUDGET_MS)
      console.log(`${label} ${moment} ${describeReading(settled, { pin: pinnedVersionOf(app, ORIGIN), mark: markNote(clearedMarkOf(app, ORIGIN), pinnedBuildOf(app, ORIGIN)), session: await sessionOf(app, ADDRESS) })}`)
      check(`${label} ${moment} was read`, settled.reading !== null)
      if (settled.reading !== null) expectNothingOfA(check, `${label} ${moment}`, settled.reading)
    }
    try {
      let app = await launchPhase(rig, { names: { 'app.eth': 'a' }, resumeWorkers: true })
      await stubNativeDialogs(app)
      const chrome = findChrome(app)
      await clickAddressBarRetrying(chrome, ADDRESS)
      await answerAccepting(app)
      check('build A loads', (await waitForTab(chrome, { address: SHOWN, title: 'update fixture A' })).ok)
      check('the tab reloaded as the app', await eventually(async () => await runsAsApp(app, ADDRESS), 30_000))
      check('the first visit pinned build A', await eventually(() => pinOf(app, ORIGIN)?.content?.cid === rootA, 25_000))
      const profile = profileOf(app)
      await closeElectronApp(app, APP_CLOSE_RACE_MS, { keepProfile: true })

      const second = await startAtB(label, rig, profile, true)
      app = second.app
      if (!second.opened || !second.asked) {
        check(`${label}: the browser showed the address with the name at build B and the question to answer`, false, second.line)
        await closeElectronApp(app)
        return
      }
      check(`${label}: the tab shows build A`, await eventually(async () => (await readAt(app, ADDRESS))?.ran === 'A', 30_000))
      console.log(`${label} watching the origin: ${await watchPartition(app, ORIGIN, WHERE.by)}`)
      console.log(`${label} what the tab holds: ${await evalAt(app, ADDRESS, `(async () => JSON.stringify({ href: location.href, hold: typeof window.holdWindow, watch: typeof window.watchForNew, writer: typeof window.writerSource, ran: window.__ranA, scripts: Array.from(document.scripts).map((script) => script.src || 'inline'), served: await fetch('/app.js', { cache: 'no-store' }).then((response) => response.text()).then((text) => String(text.length) + ' bytes, holdWindow ' + String(text.includes('holdWindow'))) }))()`, 8_000)}`)
      // The tab came from the worker's cache, where the writer has replaced `/app.js` with itself: it is given what the page defines.
      console.log(`${label} the tab is given the earlier build's functions: ${await callInPage(app, ADDRESS, hostileFunctions('A', hostile))}`)
      if (hostile.holdsWindow === true) {
        // The question about the page is open, so the shell drops a window the page opens: the page can keep none from before the update.
        const held = await callInPage(app, ADDRESS, 'window.holdWindow()')
        console.log(`${label} the tab opens a second page of the app and keeps its window: ${held}`)
        check(`${label}: a window the page opens while the question is open is dropped`, held === 'blocked')
        check(`${label}: no second page of the app is open`, (await partitionPages(app, ORIGIN, 4_000, WHERE.by)).length === 1)
      }
      await describePartition(app, WHERE, label, 'before Yes')
      await markDocuments(app, ADDRESS)
      console.log(`${label} the tab reads for the new build: ${await callInPage(app, ADDRESS, 'window.watchForNew ? window.watchForNew() : "no reader"')}`)
      console.log(`${label} the tab as the shell shows it, from Yes: ${await watchTab(app, findChrome(app), ADDRESS, TAB_TITLE)}`)
      await answerQuestion(app, 'Yes')
      const answeredAt = Date.now()
      check('Yes pinned build B', await eventually(() => pinOf(app, ORIGIN)?.content?.cid === rootB, 30_000))
      check('the tab loaded a new document', await eventually(async () => (await marksAt(app, ADDRESS)).join() === 'false', 30_000))
      check('the cover is gone', await eventually(async () => await coverWords(app) === null, 20_000))
      const settled = await eventually(() => markNote(clearedMarkOf(app, ORIGIN), pinnedBuildOf(app, ORIGIN)) === 'pin', SETTLE_BUDGET_MS)
      console.log(`${label} after Yes: the origin settled after ${String(Date.now() - answeredAt)} ms`)
      check(`${label}: the origin settled by itself`, settled)
      for (const note of await readTabWatch(app, findChrome(app))) console.log(`${label} shell ${note}`)
      const pages = await describePartition(app, WHERE, label, 'after the mark')
      check(`${label} after the mark: no page of the origin runs build A`, pages.every((page) => !page.ranA))
      check(`${label} after the mark: no page at about:blank or a blob: address is open`, strangePages(pages, ORIGIN).length === 0)
      console.log(`${label} what the tab of build A noted: ${await evalAt(app, ADDRESS, "localStorage.getItem('hostile') ?? 'nothing'", 5_000)}`)
      await holdAfterMark(app, check, WHERE, label)
      await read(app, 'after-yes')

      await reloadFirstTab(app)
      check('the reload loaded a new document', await eventually(async () => (await marksAt(app, ADDRESS)).join() === 'false', 30_000))
      await read(app, 'after-reload')
      const before = await tabsAt(app, ADDRESS)
      await openTab(app, ADDRESS)
      check('a new tab shows the address', await eventually(async () => await tabsAt(app, ADDRESS) > before, 30_000))
      await read(app, 'new-tab')
      await closeElectronApp(app, APP_CLOSE_RACE_MS, { keepProfile: true })

      const third = await startAtB(label, rig, profile, false)
      app = third.app
      if (third.opened) await read(app, 'after-restart')
      else check(`${label}: the browser showed the address after the update`, false, third.line)
      await closeElectronApp(app)
    } finally {
      await rig.close()
    }
  })
}

it('[app:installed-app-update-leaves-no-worker-or-cache-of-the-earlier-build] W1: a worker that differs per build; skipWaiting and clients.claim; no fetch handler', async () => { await proveCase(CASES[0]) }, TEST_TIMEOUT_MS)
it('[app:installed-app-update-leaves-no-worker-or-cache-of-the-earlier-build] W2: a worker that differs per build; no skipWaiting, no claim, no fetch handler', async () => { await proveCase(CASES[1]) }, TEST_TIMEOUT_MS)
it('[app:installed-app-update-leaves-no-worker-or-cache-of-the-earlier-build] W3: a worker that is the same bytes in every build and answers from a cache it filled when it installed', async () => { await proveCase(CASES[2]) }, TEST_TIMEOUT_MS)
it('[app:installed-app-update-leaves-no-worker-or-cache-of-the-earlier-build] W4: a worker that differs per build and fills a cache named after the build, with skipWaiting', async () => { await proveCase(CASES[3]) }, TEST_TIMEOUT_MS)
it('[app:installed-app-update-leaves-no-worker-or-cache-of-the-earlier-build] W4u: the same worker as W4, its page checking for a new worker on every load', async () => { await proveCase(CASES[4]) }, TEST_TIMEOUT_MS)
it('[app:installed-app-update-leaves-no-page-of-the-earlier-build-running] H1w: the earlier build\'s tab opens a page of the app when it reads that the new build answers, and runs its writer in it', async () => { await proveHostile('H1w', { opensOnNew: true }) }, TEST_TIMEOUT_MS)
it('[app:installed-app-update-leaves-no-page-of-the-earlier-build-running] H2w: the earlier build\'s tab cannot keep the window of a second page of the app while the question is open, and no page runs the earlier build once the origin has settled', async () => { await proveHostile('H2w', { holdsWindow: true }) }, TEST_TIMEOUT_MS)
