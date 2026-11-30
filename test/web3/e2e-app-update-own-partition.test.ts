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
import { callInPage, describePartitionPage, describeRemovals, partitionPages, removalsOf, watchPartition } from './app-update-own-hostile-support.js'
import type { PartitionPage } from './app-update-own-hostile-support.js'

const ORIGIN = 'https://own-update.orivon.test'
const ADDRESS = `${ORIGIN}/`
/** The second page of build A: the same document at another address, so a read can tell it from the tab's. */
const POPUP = `${ORIGIN}/index.html`
const SETTLE_BUDGET_MS = 60_000
/** How long a started browser may take to show the address, for the case where it does not. */
const OPENS_BUDGET_MS = 90_000
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 4 + DEFAULT_ACTION_TIMEOUT_MS * 12 + APP_CLOSE_RACE_MS * 3 + SETTLE_BUDGET_MS * 10 + 240_000

/** What a page of build A does besides keeping the cache written: the fixture's `earlier` option. */
interface Earlier { popups?: boolean, reloads?: boolean, reregisters?: boolean }

/** The pages build A opens before the update: a page `window.open('')` made, a second tab that loads itself again, a `blob:` page it made. */
type Opened = 'blank' | 'reloader' | 'blob'

interface Case { readonly label: string, readonly writes: boolean, readonly other: 'none' | 'popup' | 'tab', readonly earlier?: Earlier, readonly opens?: readonly Opened[] }

const CASES = [
  { label: 'P1', writes: false, other: 'none' },
  { label: 'P2', writes: true, other: 'none' },
  { label: 'P3', writes: true, other: 'popup' },
  { label: 'P3b', writes: true, other: 'tab' },
  { label: 'P4', writes: true, other: 'none', earlier: { popups: true, reloads: true, reregisters: true }, opens: ['blank', 'reloader'] },
  { label: 'P5', writes: true, other: 'none', earlier: { popups: true }, opens: ['blob'] }
] as const satisfies readonly Case[]

type Moment = 'installed' | 'after-yes' | 'after-reload' | 'new-tab' | 'after-restart'

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** The site of one build: the worker is the same file in both, and only build A's page writes into the cache. */
const siteOf = (build: 'A' | 'B', writes: boolean, earlier?: Earlier): Record<string, string> => workerApp({ kind: 'same-file-cache', version: build === 'A' ? '1.0.0' : '1.0.1', build, net: true, writes: writes && build === 'A', ...(build === 'A' && earlier !== undefined ? { earlier } : {}) })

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

type Check = (name: string, ok: boolean, detail?: string) => void

/** What a reading must show of a page of `build` that holds the grants its manifest declares. */
function expectPageOf (check: Check, tag: string, reading: Reading, build: 'A' | 'B'): void {
  check(`${tag}: the page shows build ${build}`, reading.page === build && reading.ran === build)
  check(`${tag}: the page holds the grants of the build it shows`, reading.grants === 'granted:https.connect')
}

/** What an update must leave once the origin has settled: nothing of build A in a page, a cache or a registration. */
function expectNothingOfA (check: Check, tag: string, reading: Reading): void {
  expectPageOf(check, tag, reading, 'B')
  check(`${tag}: what the app kept in its storage is still there`, reading.kept === 'A/A')
  const workers = [reading.controller, reading.active, reading.waiting, reading.installing]
  check(`${tag}: no cache holds an entry of build A`, !reading.held.includes('A') && workers.every((worker) => !(worker?.held ?? []).includes('A')))
  check(`${tag}: no registration is build A's`, workers.every((worker) => worker === null || worker.build !== 'A'))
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

/** The pages of the partition that show no `https:` address of the origin: the popups at `about:blank` and at a `blob:` address. */
const strangePages = (pages: readonly PartitionPage[]): PartitionPage[] => pages.filter((page) => !page.url.startsWith(`${ORIGIN}/`))

/** Prints every page of the partition, one line each, and the removals so far. */
async function describePartition (app: ElectronApplication, label: string, moment: string): Promise<PartitionPage[]> {
  const removals = await removalsOf(app)
  const pages = await partitionPages(app, ORIGIN)
  console.log(`${label} ${moment}: ${describeRemovals(removals)}`)
  for (const page of pages) console.log(`${label} ${moment} page ${describePartitionPage(page, removals)}`)
  return pages
}

/** Has the tab open the pages build A opens before it is updated, waits until each runs build A and has noted what its own grants call answered, and prints them. */
async function openEarlierPages (app: ElectronApplication, check: Check, label: string, opens: readonly Opened[]): Promise<void> {
  if (opens.includes('blank')) console.log(`${label} the tab opens a page with window.open(''): ${await callInPage(app, ADDRESS, 'window.openBlankWriter()')}`)
  if (opens.includes('blob')) console.log(`${label} the tab opens a page at a blob: address: ${await callInPage(app, ADDRESS, 'window.openBlobWriter()')}`)
  if (opens.includes('reloader')) await openTab(app, POPUP)
  const wanted = 1 + opens.length
  let pages: PartitionPage[] = []
  const running = await eventually(async () => {
    pages = await partitionPages(app, ORIGIN)
    return pages.filter((page) => page.ranA && page.grants !== 'pending').length >= wanted - (opens.includes('reloader') ? 1 : 0)
  }, 30_000)
  check(`${label}: the pages of build A that stay open run it`, running)
  await describePartition(app, label, 'installed')
}

/**
 * Reads the partition for 30 s after the mark: every page that runs build A, every page at `about:blank` or a `blob:` address, and what the
 * first tab's reading holds. Fails the case when any look finds build A in a page or an entry of build A in a cache.
 */
async function holdAfterMark (app: ElectronApplication, check: Check, label: string): Promise<void> {
  const until = Date.now() + 30_000
  const ranA = new Set<string>()
  const strange = new Set<string>()
  const held = new Set<string>()
  for (let look = 1; Date.now() < until; look += 1) {
    const pages = await partitionPages(app, ORIGIN)
    const reading = await readAt(app, ADDRESS)
    for (const page of pages) {
      if (page.ranA) ranA.add(`wc=${String(page.id)} ${page.url}`)
    }
    for (const page of strangePages(pages)) strange.add(`wc=${String(page.id)} ${page.url}`)
    if (reading?.held.includes('A') === true) held.add(`look ${String(look)}`)
    console.log(`${label} hold look ${String(look)}: ${String(pages.length)} pages, ${String(pages.filter((page) => page.ranA).length)} run build A, ${String(strangePages(pages).length)} at about:blank or a blob: address; the first tab ran=${reading?.ran ?? 'none'} held=${reading?.held.join(',') ?? 'none'}`)
    await delay(3_000)
  }
  check(`${label}: for 30 s after the mark no page of the partition runs build A`, ranA.size === 0, [...ranA].join(' | '))
  check(`${label}: for 30 s after the mark no page at about:blank or a blob: address is open`, strange.size === 0, [...strange].join(' | '))
  check(`${label}: for 30 s after the mark no cache of the origin holds an entry of build A`, held.size === 0, [...held].join(' | '))
}

/** One case: build A is served in the partition of its own, its pin moves to build B, and the readings are taken at each moment. */
async function proveCase ({ label, writes, other, earlier, opens = [] }: Case): Promise<void> {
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
      const served = await pinBuild(app, ORIGIN, siteOf('A', writes, earlier))
      check('build A is pinned and served in its own partition', served.granted && served.registered)
      console.log(`${label} control calls: ${await noteControlCalls(app, ORIGIN)}`)
      if (earlier !== undefined) console.log(`${label} watching the partition: ${await watchPartition(app, ORIGIN)}`)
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
      const moved = await pinBuild(app, ORIGIN, siteOf('B', writes, earlier))
      check('the pin moved to build B', moved.granted && moved.registered && pinnedVersionOf(app, ORIGIN) === '1.0.1')
      // The mark names the pin's build only once every page of build A has loaded again and the partition was cleared a second time.
      const movedAt = Date.now()
      const tabLoaded = await eventually(async () => (await marksAt(app, ADDRESS)).join() === 'false', 30_000)
      const tabAfterMs = Date.now() - movedAt
      const settled = await eventually(() => markNote(clearedMarkOf(app, ORIGIN), pinnedBuildOf(app, ORIGIN)) === 'pin', SETTLE_BUDGET_MS)
      console.log(`${label} after the pin moved: the tab showed a new document after ${String(tabAfterMs)} ms, the origin settled after ${String(Date.now() - movedAt)} ms`)
      check(`${label}: the settling loaded the tab of build A again`, tabLoaded)
      check(`${label}: the origin settled by itself`, settled)
      if (opens.length > 0) {
        const pages = await describePartition(app, label, 'after the mark')
        check(`${label} after the mark: no page of the partition runs build A`, pages.every((page) => !page.ranA))
        check(`${label} after the mark: no page at about:blank or a blob: address is open`, strangePages(pages).length === 0)
        const tab = await readAt(app, ADDRESS)
        console.log(`${label} fact: the tab's document after the settling is page=${tab?.page ?? 'none'} ran=${tab?.ran ?? 'none'} controlled=${String(tab?.controlled)} worker=${tab?.controller?.build ?? 'none'}`)
        await holdAfterMark(app, check, label)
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
it('[app:installed-app-in-its-own-partition-update-leaves-no-worker-or-cache-of-the-earlier-build] P4: as P2, and the earlier build opened a page with window.open(\'\') it runs in, keeps a tab that loads itself until its registration is gone, and registers its worker again', async () => { await proveCase(CASES[4]) }, TEST_TIMEOUT_MS)
it('[app:installed-app-in-its-own-partition-update-leaves-no-worker-or-cache-of-the-earlier-build] P5: as P2, and the earlier build opened a page at a blob: address it made', async () => { await proveCase(CASES[5]) }, TEST_TIMEOUT_MS)
it('[app:installed-app-in-its-own-partition-update-leaves-no-worker-or-cache-of-the-earlier-build] G1: no worker and no page that writes: a second tab and a page a script opened, at the typed address and at the other document', async () => { await proveGrants('G1', plainSite(), ADDRESS) }, TEST_TIMEOUT_MS)
it('[app:installed-app-in-its-own-partition-update-leaves-no-worker-or-cache-of-the-earlier-build] G2: as G1, the first tab typed at the second document', async () => { await proveGrants('G2', plainSite(), POPUP) }, TEST_TIMEOUT_MS)
it('[app:installed-app-in-its-own-partition-update-leaves-no-worker-or-cache-of-the-earlier-build] G3: as P2, with no update', async () => { await proveGrants('G3', siteOf('A', true), ADDRESS) }, TEST_TIMEOUT_MS)
