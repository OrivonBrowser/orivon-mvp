// What an installed app that runs in a partition of its own keeps of its earlier build once its pin has moved to another. Build A is
// pinned, served in the partition of its origin, and its service worker (the same file in both builds, answering pages from a cache it
// filled) controls the page; the pin then moves to build B by the call an install makes once the new pin has landed. Each case is read
// at four moments: right after the move, after one reload, in a new tab, and after the browser is closed and started again. A reading
// is the page's build, the build its script ran, the build the worker answers, the caches and the build each holds, the workers
// behind it, what the page's grants call said, what it kept in its storage, the pin's version, whether the shell's mark names the
// pin's build, and which session the tab runs in; each is held until it has stopped changing and printed as one line.
//
// P1: nothing of build A runs but its tab. P2: build A's page also puts a response of its own into the cache the worker answers
// from, every 50 ms and when it is hidden. P3: as P2, and a second page of build A, opened from the tab with `window.open`, stays open
// through the move. P3b: as P3 with the second page in a tab the shell opened.
//
// Under the driver a service worker that answers pages can stay parked before it loads its script, and the tab it answers then waits
// on the loading screen for as long as the browser runs (test/README.md section A driven launch holds service workers). So every launch
// here asks for the worker watcher with `resumeWorkers: true`. A start of the browser is made once: one that shows no tab at the address
// within `OPENS_BUDGET_MS` fails the case, with the line it printed.
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication } from 'playwright'
import { assertNoElectronSurvivors, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, runPhase } from '../support/e2e-helpers.js'
import { launchShell } from '../support/qa-helpers.js'
import { workerWatchNotes } from '../support/resume-workers.mjs'
import { workerApp } from '../apps/app-update/worker-site.mjs'
import { eventually, markDocuments, marksAt, openTab, profileOf } from './app-update-support.js'
import { clearedMarkOf, describeReading, evalAt, markNote, pagesNow, pinnedBuildOf, pinnedVersionOf, readAt, reloadFirstTab, sessionOf, settledReading, tabsAt } from './app-update-worker-support.js'
import { openFromPage, pinBuild } from './app-update-own-support.js'

const ORIGIN = 'https://own-update.orivon.test'
const ADDRESS = `${ORIGIN}/`
/** The second page of build A: the same document at another address, so a read can tell it from the tab's. */
const POPUP = `${ORIGIN}/index.html`
const SETTLE_BUDGET_MS = 60_000
/** How long a started browser may take to show the address, for the case where it does not. */
const OPENS_BUDGET_MS = 90_000
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 4 + DEFAULT_ACTION_TIMEOUT_MS * 12 + APP_CLOSE_RACE_MS * 3 + SETTLE_BUDGET_MS * 10 + 240_000

const CASES = [
  { label: 'P1', writes: false, other: 'none' },
  { label: 'P2', writes: true, other: 'none' },
  { label: 'P3', writes: true, other: 'popup' },
  { label: 'P3b', writes: true, other: 'tab' }
] as const

type Moment = 'installed' | 'after-yes' | 'after-reload' | 'new-tab' | 'after-restart'

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** The site of one build: the worker is the same file in both, and only build A's page writes into the cache. */
const siteOf = (build: 'A' | 'B', writes: boolean): Record<string, string> => workerApp({ kind: 'same-file-cache', version: build === 'A' ? '1.0.0' : '1.0.1', build, net: true, writes: writes && build === 'A' })

/** The browser started once on `profile` (a fresh one when none). */
async function launchOn (profile: string | undefined): Promise<Awaited<ReturnType<typeof launchShell>>> {
  return await launchShell({ resumeWorkers: true, ...(profile === undefined ? {} : { reuseProfile: profile }) })
}

/** Types the address and waits for a tab at it, once: `opened` is false when none showed it within `OPENS_BUDGET_MS`, and `line` says what the pages and the worker watcher were doing then. */
async function showAddress (label: string, { app, chrome }: Awaited<ReturnType<typeof launchShell>>): Promise<{ opened: boolean, line: string }> {
  await clickAddressBarRetrying(chrome, ADDRESS)
  const began = Date.now()
  const opened = await eventually(async () => await tabsAt(app, ADDRESS) > 0, OPENS_BUDGET_MS)
  const seconds = String(Math.round((Date.now() - began) / 1000))
  const watched = workerWatchNotes(app)
  const line = `${label} start: ${opened ? 'the address opened' : 'nothing opened'} after ${seconds} s${opened ? '' : `: ${await pagesNow(app)}; the worker watcher: ${watched.length === 0 ? 'nothing' : watched.join(' | ')}`}`
  console.log(line)
  return { opened, line }
}

/** What a page that answered no reading can still be asked, each bounded, one line each. */
async function describeSilence (app: ElectronApplication, address: string, what: string): Promise<void> {
  const probes: Array<[string, string]> = [
    ['ready state', 'document.readyState + " " + document.visibilityState'],
    ['a timer of 200 ms', 'new Promise((resolve) => { setTimeout(() => { resolve("ended") }, 200) })'],
    ['the cache names', 'caches.keys().then((names) => names.join(",") || "none")'],
    ['the registration', 'navigator.serviceWorker.getRegistration().then((registration) => registration === undefined ? "none" : "found")'],
    ['the controller', 'String(navigator.serviceWorker.controller === null ? "none" : navigator.serviceWorker.controller.state)']
  ]
  for (const [name, code] of probes) console.log(`${what} silent, ${name}: ${await evalAt(app, address, code, 5_000)}`)
}

/** Whether a page runs its own timers and holds its grants' answer, for the second page of a case: one line each. */
async function describeLife (app: ElectronApplication, address: string, what: string): Promise<void> {
  const probes: Array<[string, string]> = [
    ['ready state', 'document.readyState + " " + document.visibilityState'],
    ['a timer of 200 ms', 'new Promise((resolve) => { setTimeout(() => { resolve("ended") }, 200) })'],
    ['window.orivon', 'typeof window.orivon + " " + typeof (window.orivon && window.orivon.app)'],
    ['the opener', 'window.opener === null ? "none" : "kept"'],
    ['the grants call', 'window.orivon.app.grants().then((grants) => grants.map((grant) => grant.capability).join(","), (error) => "rejected " + (error && error.code))']
  ]
  for (const [name, code] of probes) console.log(`${what} alive, ${name}: ${await evalAt(app, address, code, 5_000)}`)
}

/** One case: build A is served in the partition of its own, its pin moves to build B, and the readings are taken at each moment. */
async function proveCase ({ label, writes, other }: (typeof CASES)[number]): Promise<void> {
  await runPhase(`app-update-own-partition-${label}`, async (check) => {
    const record = async (app: ElectronApplication, moment: Moment): Promise<void> => {
      const where = async (address: string, name: string): Promise<void> => {
        const settled = await settledReading(app, address, 8_000, SETTLE_BUDGET_MS)
        const session = await sessionOf(app, address)
        const line = describeReading(settled, { pin: pinnedVersionOf(app, ORIGIN), mark: markNote(clearedMarkOf(app, ORIGIN), pinnedBuildOf(app, ORIGIN)), session: session.startsWith('partition') ? 'own' : session })
        console.log(`${label} ${moment} ${name} ${line}`)
        check(`${label} ${moment} ${name} was read`, settled.reading !== null)
        // A page that answers no reading: which of its own calls ends and which does not says why.
        if (settled.reading === null) await describeSilence(app, address, `${label} ${moment} ${name}`)
      }
      await where(ADDRESS, 'tab')
      if (other !== 'none' && moment !== 'after-restart') await where(POPUP, other)
    }
    let running: ElectronApplication | undefined
    try {
      const first = await launchOn(undefined)
      const app = first.app
      running = app
      // Nothing is pinned at the origin yet, so the build is pinned and served before the address is typed.
      const served = await pinBuild(app, ORIGIN, siteOf('A', writes))
      check('build A is pinned and served in its own partition', served.granted && served.registered)
      const opens = await showAddress(`${label} first`, first)
      if (!opens.opened) {
        check(`${label}: the browser showed the address with build A pinned`, false, opens.line)
        return
      }
      check('the tab shows build A', await eventually(async () => (await readAt(app, ADDRESS))?.ran === 'A', 30_000))
      const controlled = async (): Promise<boolean> => (await readAt(app, ADDRESS))?.controlled === true
      let controls = await eventually(controlled, 20_000)
      if (!controls) {
        await reloadFirstTab(app)
        controls = await eventually(controlled, 30_000)
      }
      check('the worker controls the page', controls)
      if (other !== 'none') {
        if (other === 'popup') await openFromPage(app, ADDRESS, POPUP)
        else await openTab(app, POPUP)
        check('a second page of build A is open', await eventually(async () => (await readAt(app, POPUP))?.ran === 'A', 30_000))
        await describeLife(app, POPUP, `${label} the second page`)
      }
      await record(app, 'installed')
      const profile = profileOf(app)

      // The pin moves to build B: the call an install makes after it has written the new pin.
      await markDocuments(app, ADDRESS)
      const moved = await pinBuild(app, ORIGIN, siteOf('B', writes))
      check('the pin moved to build B', moved.granted && moved.registered && pinnedVersionOf(app, ORIGIN) === '1.0.1')
      await record(app, 'after-yes')

      await reloadFirstTab(app)
      check('the reload loaded a new document', await eventually(async () => (await marksAt(app, ADDRESS)).join() === 'false', 30_000))
      await record(app, 'after-reload')

      const before = await tabsAt(app, ADDRESS)
      await openTab(app, ADDRESS)
      check('a new tab shows the address', await eventually(async () => await tabsAt(app, ADDRESS) > before, 30_000))
      await record(app, 'new-tab')
      await closeElectronApp(app, APP_CLOSE_RACE_MS, { keepProfile: true })
      running = undefined

      const second = await launchOn(profile)
      running = second.app
      const restarted = await showAddress(`${label} second`, second)
      if (restarted.opened) await record(second.app, 'after-restart')
      else check(`${label}: the browser showed the address after the update`, false, restarted.line)
      await closeElectronApp(second.app)
      running = undefined
    } finally {
      if (running !== undefined) await closeElectronApp(running).catch(() => undefined)
    }
  })
}

it('P1: an app in a partition of its own, its pin moved to another build, one tab', async () => { await proveCase(CASES[0]) }, TEST_TIMEOUT_MS)
it('P2: as P1, the earlier build\'s page keeps writing into the cache its worker answers from', async () => { await proveCase(CASES[1]) }, TEST_TIMEOUT_MS)
it('P3: as P2, and a second page of the earlier build, opened from the tab with window.open, stays open', async () => { await proveCase(CASES[2]) }, TEST_TIMEOUT_MS)
it('P3b: as P2, and a second page of the earlier build stays open in a tab', async () => { await proveCase(CASES[3]) }, TEST_TIMEOUT_MS)
