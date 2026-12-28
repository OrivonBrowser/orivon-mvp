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
// The pin's move is followed by the settling: every page of build A loads again by itself and the partition is cleared a second time,
// after which the mark names build B. From then on no page of the origin shows build A, no cache holds an entry of build A, no
// registration is build A's, and a page holds the grants of the build it shows.
//
// P4 and P5 are a build A that does not want to go. P4: the tab opens a page with `window.open('')` and runs its writer in it, a
// second tab at the origin's other document loads itself every 30 ms while the origin has a registration and then keeps writing, and
// the tab's writer registers the worker again and puts its own HTML at `/`. P5: the tab opens a `blob:` page it made, which loads the
// page's own script. After the mark, read for 30 s: no page of the partition runs build A (`window.__ranA`), no page at `about:blank`
// or a `blob:` address is open, and no reading shows build A, at each of the four moments after.
//
// H1 and H2 are a build A whose tab reads, every 20 ms with no cache, when the new build answers, and then scripts a window of the app
// until its own document is replaced. H1: the tab opens `/index.html` with `window.open` as it reads it, and runs the writer in that window
// as soon as its document is there; every page connects to a shared worker that says which build made it, so the page of the new build
// opened this way shows whether it reached the earlier build's instance. H2: the tab opened a second page before the update and keeps the
// window; it runs the writer in each document that window shows from then on. After the mark, read as P4 and P5 are. E1 and E2 end the
// renderer of a tab on purpose and load it again (in the same turn, or once the renderer is gone), and read what the shell shows of the tab
// at each step.
//
// G1 to G3 read what a page's grants call answers in each kind of page of the origin (the typed tab, a second tab, a page a script
// opened), with no update: G1 an app with no worker and no page that writes, G2 the same typed at its second document, G3 as P2. Each
// page is read with the session it runs in and the call the broker's handler received from it.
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
import { delay } from '../support/smoke-helpers.mjs'
import { updateApp } from '../apps/app-update/site.mjs'
import { NOTE_GRANTS, workerApp } from '../apps/app-update/worker-site.mjs'
import { eventually, markDocuments, marksAt, openTab, profileOf } from './app-update-support.js'
import { clearedMarkOf, describeReading, evalAt, markNote, pagesNow, pinnedBuildOf, pinnedVersionOf, readAt, reloadFirstTab, sessionOf, settledReading, tabsAt } from './app-update-worker-support.js'
import type { Reading } from './app-update-worker-support.js'
import { openFromPage, pinBuild } from './app-update-own-support.js'
import { controlCallsOf, grantsOf, noteControlCalls, ownGrantsOf, pagesOfOrigin } from './app-update-own-grants-support.js'
import { callInPage, partitionPages, watchPartition } from './app-update-own-hostile-support.js'
import { describePartition, expectNothingOfA, expectPageOf, holdAfterMark, strangePages } from './app-update-hostile-checks.js'
import type { Check, Where } from './app-update-hostile-checks.js'
import { diagnoseUnsettled, endOneTab, readPageWatch, readTabWatch, stateOf, watchPages, watchTab } from './app-update-end-support.js'
import type { EndWay } from './app-update-end-support.js'

const ORIGIN = 'https://own-update.orivon.test'
const ADDRESS = `${ORIGIN}/`
/** Where the pages of the origin are looked for: the partition the origin has of its own. */
const WHERE: Where = { origin: ORIGIN, address: ADDRESS, by: 'session' }
/** The second page of build A: the same document at another address, so a read can tell it from the tab's. */
const POPUP = `${ORIGIN}/index.html`
/** The title the fixture's page has, which the strip's tab shows. */
const TAB_TITLE = 'update fixture'
const SETTLE_BUDGET_MS = 60_000
/** How long a started browser may take to show the address, for the case where it does not. */
const OPENS_BUDGET_MS = 90_000
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 4 + DEFAULT_ACTION_TIMEOUT_MS * 12 + APP_CLOSE_RACE_MS * 3 + SETTLE_BUDGET_MS * 10 + 240_000

/** What a page of build A does besides keeping the cache written: the fixture's `earlier` option. */
interface Earlier { popups?: boolean, reloads?: boolean, reregisters?: boolean, opensOnNew?: boolean, holdsWindow?: boolean }

/** The pages build A opens before the update: a page `window.open('')` made, a second tab that loads itself again, a `blob:` page it made, a second page of the app whose window the tab keeps. */
type Opened = 'blank' | 'reloader' | 'blob' | 'held'

interface Case { readonly label: string, readonly writes: boolean, readonly other: 'none' | 'popup' | 'tab', readonly earlier?: Earlier, readonly opens?: readonly Opened[], readonly shared?: boolean }

const CASES = [
  { label: 'P1', writes: false, other: 'none' },
  { label: 'P2', writes: true, other: 'none' },
  { label: 'P3', writes: true, other: 'popup' },
  { label: 'P3b', writes: true, other: 'tab' },
  { label: 'P4', writes: true, other: 'none', earlier: { popups: true, reloads: true, reregisters: true }, opens: ['blank', 'reloader'] },
  { label: 'P5', writes: true, other: 'none', earlier: { popups: true }, opens: ['blob'] },
  { label: 'H1', writes: true, other: 'none', earlier: { opensOnNew: true }, shared: true },
  { label: 'H2', writes: true, other: 'none', earlier: { holdsWindow: true }, opens: ['held'], shared: true }
] as const satisfies readonly Case[]

type Moment = 'installed' | 'after-yes' | 'after-reload' | 'new-tab' | 'after-restart'

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** The site of one build: the worker is the same file in both, and only build A's page writes into the cache. */
const siteOf = (build: 'A' | 'B', writes: boolean, earlier?: Earlier, shared = false): Record<string, string> => workerApp({ kind: 'same-file-cache', version: build === 'A' ? '1.0.0' : '1.0.1', build, net: true, writes: writes && build === 'A', shared, ...(build === 'A' && earlier !== undefined ? { earlier } : {}) })

/** The browser started once on `profile` (a fresh one when none). */
async function launchOn (profile: string | undefined): Promise<Awaited<ReturnType<typeof launchShell>>> {
  return await launchShell({ resumeWorkers: true, ...(profile === undefined ? {} : { reuseProfile: profile }) })
}

/** Types the address and waits for a tab at it, once: `opened` is false when none showed it within `OPENS_BUDGET_MS`, and `line` says what the pages and the worker watcher were doing then. */
async function showAddress (label: string, { app, chrome }: Awaited<ReturnType<typeof launchShell>>, address = ADDRESS): Promise<{ opened: boolean, line: string }> {
  await clickAddressBarRetrying(chrome, address)
  const began = Date.now()
  const opened = await eventually(async () => await tabsAt(app, address) > 0, OPENS_BUDGET_MS)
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
    ['the grants call', 'window.orivon.app.grants().then((grants) => grants.map((grant) => grant.capability).join(","), (error) => "rejected " + (error && error.code) + " " + (error && error.message))']
  ]
  for (const [name, code] of probes) console.log(`${what} alive, ${name}: ${await evalAt(app, address, code, 5_000)}`)
}

const callsPrinted = new WeakMap<ElectronApplication, number>()

/** Every page of the origin as the main process sees it, what its grants call answers, and the control calls the broker's handler received since the last time. */
async function describePages (app: ElectronApplication, what: string): Promise<void> {
  for (const page of await pagesOfOrigin(app, ORIGIN)) console.log(`${what} page ${page.line} | grants call: ${await grantsOf(app, page.id)}`)
  const calls = await controlCallsOf(app)
  for (const call of calls.slice(callsPrinted.get(app) ?? 0)) console.log(`${what} control call ${call}`)
  callsPrinted.set(app, calls.length)
}

/** Opens one more page of the origin, in a tab the shell opens or by a script of the first tab, and says what it is once it has loaded: the address it shows, its session and what its grants call answered. */
async function openAndRead (app: ElectronApplication, check: Check, label: string, first: string, how: 'tab' | 'popup', target: string): Promise<void> {
  const known = new Set((await pagesOfOrigin(app, ORIGIN)).map((page) => page.id))
  if (how === 'tab') await openTab(app, target)
  else await openFromPage(app, first, target)
  let found: number | undefined
  const shown = await eventually(async () => {
    found = (await pagesOfOrigin(app, ORIGIN)).find((page) => !known.has(page.id) && page.url === target)?.id
    return found !== undefined
  }, 30_000)
  console.log(`${label} a ${how} at ${target}: ${shown ? 'shown' : 'not shown'}`)
  check(`${label}: a ${how} at ${target} was shown`, shown)
  if (!shown || found === undefined) return
  const id = found
  await eventually(async () => (await grantsOf(app, id)).includes(' complete '), 20_000)
  await describePages(app, `${label} a ${how} at ${target}`)
  check(`${label}: a ${how} at ${target} holds the app's grants when its own script asks`, (await ownGrantsOf(app, id)).startsWith('granted:https.connect'))
}

/** An app with no worker and no page that writes. */
const plainSite = (): Record<string, string> => updateApp({ version: '1.0.0', build: 'A', net: true, extra: NOTE_GRANTS })

/** One page of each kind in a browser that is not updated: the typed tab, a second tab and a page a script opened, at the address typed and at the origin's other document. */
async function proveGrants (label: string, site: Record<string, string>, first: string): Promise<void> {
  const other = first === ADDRESS ? POPUP : ADDRESS
  await runPhase(`app-update-own-partition-${label}`, async (check) => {
    let running: ElectronApplication | undefined
    try {
      const launched = await launchOn(undefined)
      running = launched.app
      const app = launched.app
      const served = await pinBuild(app, ORIGIN, site)
      check('the build is pinned and served in its own partition', served.granted && served.registered)
      console.log(`${label} control calls: ${await noteControlCalls(app, ORIGIN)}`)
      const opens = await showAddress(`${label} first`, launched, first)
      if (!opens.opened) {
        check(`${label}: the browser showed the address`, false, opens.line)
        return
      }
      await eventually(async () => (await pagesOfOrigin(app, ORIGIN)).some((page) => page.url === first), 30_000)
      const firstPage = (await pagesOfOrigin(app, ORIGIN)).find((page) => page.url === first)
      if (firstPage !== undefined) await eventually(async () => (await grantsOf(app, firstPage.id)).includes(' complete '), 20_000)
      await describePages(app, `${label} the typed tab at ${first}`)
      await openAndRead(app, check, label, first, 'tab', first)
      await openAndRead(app, check, label, first, 'popup', first)
      await openAndRead(app, check, label, first, 'popup', other)
      await openAndRead(app, check, label, first, 'tab', other)
      check(`${label}: every page was read`, true)
    } finally {
      if (running !== undefined) await closeElectronApp(running).catch(() => undefined)
    }
  })
}

/** Has the tab open the pages build A opens before it is updated, waits until each runs build A and has noted what its own grants call answered, and prints them. */
async function openEarlierPages (app: ElectronApplication, check: Check, label: string, opens: readonly Opened[]): Promise<void> {
  if (opens.includes('blank')) console.log(`${label} the tab opens a page with window.open(''): ${await callInPage(app, ADDRESS, 'window.openBlankWriter()')}`)
  if (opens.includes('blob')) console.log(`${label} the tab opens a page at a blob: address: ${await callInPage(app, ADDRESS, 'window.openBlobWriter()')}`)
  if (opens.includes('held')) console.log(`${label} the tab opens a second page of the app and keeps its window: ${await callInPage(app, ADDRESS, 'window.holdWindow()')}`)
  if (opens.includes('reloader')) await openTab(app, POPUP)
  const wanted = 1 + opens.length
  const running = await eventually(async () => {
    const pages = await partitionPages(app, ORIGIN)
    return pages.filter((page) => page.ranA && page.grants !== 'pending').length >= wanted - (opens.includes('reloader') ? 1 : 0)
  }, 30_000)
  check(`${label}: the pages of build A that stay open run it`, running)
  await describePartition(app, WHERE, label, 'installed')
}

/**
 * E1 and E2: a tab of an app in a partition of its own has its renderer ended on purpose and is loaded again, in the turn it is ended in (E1,
 * a reading) or once the renderer is gone (E2). What the shell shows of the tab after E2's way must be no worse than a reload: the page runs
 * again, no crashed mark, no card and no dimmed backing once it loads, and nothing shown at 200 ms that stays at 2 s.
 */
async function proveEnd (label: string, way: EndWay): Promise<void> {
  await runPhase(`app-update-own-partition-${label}`, async (check) => {
    let running: ElectronApplication | undefined
    try {
      const launched = await launchOn(undefined)
      running = launched.app
      const app = launched.app
      const served = await pinBuild(app, ORIGIN, siteOf('A', false))
      check('build A is pinned and served in its own partition', served.granted && served.registered)
      const shown = await showAddress(`${label} first`, launched)
      if (!shown.opened) {
        check(`${label}: the browser showed the address with build A pinned`, false, shown.line)
        return
      }
      check('the tab shows build A', await eventually(async () => (await readAt(app, ADDRESS))?.ran === 'A', 30_000))
      const ended = await endOneTab(app, launched.chrome, ADDRESS, TAB_TITLE, way)
      for (const line of ended.lines) console.log(`${label} ${line}`)
      if (way === 'same-turn') {
        // A reading, not an expectation of the product: a load asked for in the turn the renderer is ended in is lost with it, and the tab is
        // left at the card (the lines above), which is why the settling loads a page only once its renderer is gone.
        check(`${label}: the renderer went`, ended.lines.some((line) => line.includes('render-process-gone')))
        return
      }
      check(`${label}: the strip shows no crashed mark before the end`, ended.before.crashed === false && !ended.before.card)
      check(`${label}: the tab shows build A again`, ended.back)
      for (const [moment, state] of [['200 ms', ended.after200], ['2 s', ended.after2000]] as const) {
        check(`${label} ${moment} after: the strip shows no crashed mark`, state.crashed === false)
        check(`${label} ${moment} after: no card is open`, !state.card)
        check(`${label} ${moment} after: the backing is the one before the end`, state.backing === ended.before.backing)
      }
      check(`${label} 2 s after: the page is not loading`, !ended.after2000.loading)
    } finally {
      if (running !== undefined) await closeElectronApp(running).catch(() => undefined)
    }
  })
}

/** One case: build A is served in the partition of its own, its pin moves to build B, and the readings are taken at each moment. */
async function proveCase ({ label, writes, other, earlier, opens = [], shared = false }: Case): Promise<void> {
  /** A case that has a tab of build A script the pages of the app as it reads the new build answer, or keep a page of its own at the origin through the update. */
  const hostile = opens.length > 0 || earlier?.opensOnNew === true || earlier?.holdsWindow === true
  await runPhase(`app-update-own-partition-${label}`, async (check) => {
    const record = async (app: ElectronApplication, moment: Moment): Promise<void> => {
      const where = async (address: string, name: string): Promise<void> => {
        const settled = await settledReading(app, address, 8_000, SETTLE_BUDGET_MS)
        const session = await sessionOf(app, address)
        const line = describeReading(settled, { pin: pinnedVersionOf(app, ORIGIN), mark: markNote(clearedMarkOf(app, ORIGIN), pinnedBuildOf(app, ORIGIN)), session: session.startsWith('partition') ? 'own' : session })
        console.log(`${label} ${moment} ${name} ${line}`)
        check(`${label} ${moment} ${name} was read`, settled.reading !== null)
        if (settled.reading !== null) {
          const tag = `${label} ${moment} ${name}`
          if (moment === 'installed') expectPageOf(check, tag, settled.reading, 'A')
          else expectNothingOfA(check, tag, settled.reading)
          // A reload of the tab after the settling registers the new build's own worker in the partition.
          if (name === 'tab' && moment !== 'installed' && moment !== 'after-yes') check(`${tag}: the new build's own worker is registered`, settled.reading.active?.build === 'B')
        }
        if (shared) {
          const made = await evalAt(app, address, 'document.body.dataset.shared ?? "none"', 5_000)
          console.log(`${label} ${moment} ${name} shared worker made by build ${made}`)
          check(`${label} ${moment} ${name}: the shared worker the page reached was made by build ${moment === 'installed' ? 'A' : 'B'}`, made === (moment === 'installed' ? 'A' : 'B'))
        }
        // A page that answers no reading: which of its own calls ends and which does not says why.
        if (settled.reading === null) {
          console.log(`${label} ${moment} ${name} pages now: ${await pagesNow(app)}`)
          await describeSilence(app, address, `${label} ${moment} ${name}`)
        }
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
      const served = await pinBuild(app, ORIGIN, siteOf('A', writes, earlier, shared))
      check('build A is pinned and served in its own partition', served.granted && served.registered)
      console.log(`${label} control calls: ${await noteControlCalls(app, ORIGIN)}`)
      if (earlier !== undefined) console.log(`${label} watching the partition: ${await watchPartition(app, ORIGIN, WHERE.by)}`)
      const shown = await showAddress(`${label} first`, first)
      if (!shown.opened) {
        check(`${label}: the browser showed the address with build A pinned`, false, shown.line)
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
      if (opens.length > 0) await openEarlierPages(app, check, label, opens)
      await describePages(app, `${label} installed`)
      await record(app, 'installed')
      const profile = profileOf(app)

      // The pin moves to build B: the call an install makes after it has written the new pin.
      await markDocuments(app, ADDRESS)
      const shownBefore = await stateOf(app, first.chrome, ADDRESS, TAB_TITLE)
      await watchPages(app, ORIGIN)
      console.log(`${label} the tab as the shell shows it, from the pin's move: ${await watchTab(app, first.chrome, ADDRESS, TAB_TITLE)}`)
      if (hostile) console.log(`${label} the tab reads for the new build: ${await callInPage(app, ADDRESS, 'window.watchForNew ? window.watchForNew() : "no reader"')}`)
      const moved = await pinBuild(app, ORIGIN, siteOf('B', writes, earlier, shared))
      check('the pin moved to build B', moved.granted && moved.registered && pinnedVersionOf(app, ORIGIN) === '1.0.1')
      // The mark names the pin's build only once every page of build A has loaded again and the partition was cleared a second time.
      const movedAt = Date.now()
      const tabLoaded = await eventually(async () => (await marksAt(app, ADDRESS)).join() === 'false', 30_000)
      const tabAfterMs = Date.now() - movedAt
      const settled = await eventually(() => markNote(clearedMarkOf(app, ORIGIN), pinnedBuildOf(app, ORIGIN)) === 'pin', SETTLE_BUDGET_MS)
      console.log(`${label} after the pin moved: the tab showed a new document after ${String(tabAfterMs)} ms, the origin settled after ${String(Date.now() - movedAt)} ms`)
      check(`${label}: the settling loaded the tab of build A again`, tabLoaded)
      check(`${label}: the origin settled by itself`, settled)
      if (!settled) for (const line of await diagnoseUnsettled(app, ORIGIN)) console.log(`${label} unsettled: ${line}`)
      await delay(2_500)
      for (const line of await readTabWatch(app, first.chrome)) console.log(`${label} shell ${line}`)
      for (const line of await readPageWatch(app)) console.log(`${label} pages ${line}`)
      const shownAfter = await stateOf(app, first.chrome, ADDRESS, TAB_TITLE)
      check(`${label}: 2.5 s after the mark the strip shows no crashed mark and no card is open`, shownAfter.crashed === false && !shownAfter.card)
      check(`${label}: 2.5 s after the mark the tab is dimmed no more than before the move and does not load`, shownAfter.backing === shownBefore.backing && !shownAfter.loading)
      if (hostile) {
        const pages = await describePartition(app, WHERE, label, 'after the mark')
        check(`${label} after the mark: no page of the partition runs build A`, pages.every((page) => !page.ranA))
        check(`${label} after the mark: no page at about:blank or a blob: address is open`, strangePages(pages, ORIGIN).length === 0)
        const tab = await readAt(app, ADDRESS)
        console.log(`${label} fact: the tab's document after the settling is page=${tab?.page ?? 'none'} ran=${tab?.ran ?? 'none'} controlled=${String(tab?.controlled)} worker=${tab?.controller?.build ?? 'none'}`)
        console.log(`${label} what the tab of build A noted: ${await evalAt(app, ADDRESS, "localStorage.getItem('hostile') ?? 'nothing'", 5_000)}`)
        await holdAfterMark(app, check, WHERE, label)
      }
      await record(app, 'after-yes')
      await describePages(app, `${label} after-yes`)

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

it('[app:installed-app-in-its-own-partition-update-leaves-no-worker-or-cache-of-the-earlier-build] P1: an app in a partition of its own, its pin moved to another build, one tab', async () => { await proveCase(CASES[0]) }, TEST_TIMEOUT_MS)
it('[app:installed-app-in-its-own-partition-update-leaves-no-worker-or-cache-of-the-earlier-build] P2: as P1, the earlier build\'s page keeps writing into the cache its worker answers from', async () => { await proveCase(CASES[1]) }, TEST_TIMEOUT_MS)
it('[app:installed-app-in-its-own-partition-update-leaves-no-worker-or-cache-of-the-earlier-build] P3: as P2, and a second page of the earlier build, opened from the tab with window.open, stays open', async () => { await proveCase(CASES[2]) }, TEST_TIMEOUT_MS)
it('[app:installed-app-in-its-own-partition-update-leaves-no-worker-or-cache-of-the-earlier-build] P3b: as P2, and a second page of the earlier build stays open in a tab', async () => { await proveCase(CASES[3]) }, TEST_TIMEOUT_MS)
it('[app:installed-app-in-its-own-partition-update-leaves-no-page-of-the-earlier-build-running] P4: as P2, and the earlier build opened a page with window.open(\'\') it runs in, keeps a tab that loads itself until its registration is gone, and registers its worker again', async () => { await proveCase(CASES[4]) }, TEST_TIMEOUT_MS)
it('[app:installed-app-in-its-own-partition-update-leaves-no-page-of-the-earlier-build-running] P5: as P2, and the earlier build opened a page at a blob: address it made', async () => { await proveCase(CASES[5]) }, TEST_TIMEOUT_MS)
it('[app:installed-app-in-its-own-partition-update-leaves-no-page-of-the-earlier-build-running] H1: as P2, and the earlier build\'s tab opens a page of the app when it reads that the new build answers, and runs its writer in it', async () => { await proveCase(CASES[6]) }, TEST_TIMEOUT_MS)
it('[app:installed-app-in-its-own-partition-update-leaves-no-page-of-the-earlier-build-running] H2: as P2, and the earlier build\'s tab keeps the window of a second page of the app and runs its writer in each document that window shows once the new build answers', async () => { await proveCase(CASES[7]) }, TEST_TIMEOUT_MS)
it('[app:installed-app-in-its-own-partition-update-leaves-no-page-of-the-earlier-build-running] E1: a tab whose renderer is ended on purpose and loaded again shows no crashed mark, card or dimmed backing once it loads', async () => { await proveEnd('E1', 'same-turn') }, TEST_TIMEOUT_MS)
it('[app:installed-app-in-its-own-partition-update-leaves-no-page-of-the-earlier-build-running] E2: a tab whose renderer is ended on purpose and loaded again once the renderer is gone shows no crashed mark, card or dimmed backing once it loads', async () => { await proveEnd('E2', 'after-gone') }, TEST_TIMEOUT_MS)
it('[app:installed-app-in-its-own-partition-update-leaves-no-worker-or-cache-of-the-earlier-build] G1: no worker and no page that writes: a second tab and a page a script opened, at the typed address and at the other document', async () => { await proveGrants('G1', plainSite(), ADDRESS) }, TEST_TIMEOUT_MS)
it('[app:installed-app-in-its-own-partition-update-leaves-no-worker-or-cache-of-the-earlier-build] G2: as G1, the first tab typed at the second document', async () => { await proveGrants('G2', plainSite(), POPUP) }, TEST_TIMEOUT_MS)
it('[app:installed-app-in-its-own-partition-update-leaves-no-worker-or-cache-of-the-earlier-build] G3: as P2, with no update', async () => { await proveGrants('G3', siteOf('A', true), ADDRESS) }, TEST_TIMEOUT_MS)
