// A browser started on a profile that holds an installed site shows the site, whoever answers its page. A site is installed at a
// `.eth` name and its service worker controls the page; the browser is then closed and started again on the same profile, and every
// start must show a committed document at the address within a bound. A start that does not says what the tabs and the shell's
// workers did from the moment the address was typed, what the main process wrote, and what the worker watcher did.
// The cases: a worker that answers navigations and scripts from a cache it filled (the kind a precache tool writes), a worker with no
// `fetch` handler, a site with no worker at all, and the first site again with nothing driving the browser (the address on the command
// line, the main process's own inspector for reads), which is how a person starts it.
//
// Under the driver a service worker that answers pages can stay parked before it loads its script, and the tab it answers then waits
// on the loading screen for as long as the browser runs (test/README.md section A driven launch holds service workers). So every driven
// launch here asks for the worker watcher with `resumeWorkers: true`, and each start prints what the watcher did; the undriven start has
// no driver, so no pause and no watcher.
import { afterAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { findChrome, HERMETIC_RESOLVER, waitForTab } from '../support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, runPhase, shownOnIpfs } from '../support/e2e-helpers.js'
import { answerAccepting, stubNativeDialogs } from '../support/question-support.js'
import { workerWatchNotes } from '../support/resume-workers.mjs'
import { launchOf, startUndriven } from '../support/undriven-shell.js'
import { updateApp } from '../apps/app-update/site.mjs'
import { workerApp } from '../apps/app-update/worker-site.mjs'
import { eventually, launchPhase, pinOf, profileOf, runsAsApp, startRig } from './app-update-support.js'
import type { Rig } from './app-update-support.js'
import { linesWithoutNoise, loadingScreenText, mainLinesOf, pageStateAt, pageStateUndriven, reloadFirstTab, startLogOf, tabsNow, tabsNowUndriven, tabsShowing, tabsShowingUndriven, watchStart } from './installed-worker-start-support.js'

const ORIGIN = 'https://app.eth'
const ADDRESS = `${ORIGIN}/`
const SHOWN = shownOnIpfs(ADDRESS)
/** How long a started browser may take to show the site. */
const OPENS_WITHIN_MS = 60_000
const INSTALL_BUDGET_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 2 + DEFAULT_ACTION_TIMEOUT_MS * 8 + 180_000
const START_BUDGET_MS = OPENS_WITHIN_MS + APP_CLOSE_RACE_MS + ADDRESS_BAR_STABLE_TIMEOUT_MS + 60_000

type Kind = 'same-file-cache' | 'takes-over' | 'no-worker'

interface Case {
  readonly label: string
  readonly kind: Kind
  readonly starts: number
  /** Whether the browser runs under the driver, with the address typed, or with nothing driving it and the address on its command line. */
  readonly driven: boolean
}

const S1: Case = { label: 'S1', kind: 'same-file-cache', starts: 8, driven: true }
const C1: Case = { label: 'C1', kind: 'takes-over', starts: 4, driven: true }
const C2: Case = { label: 'C2', kind: 'no-worker', starts: 4, driven: true }
const C3: Case = { label: 'C3', kind: 'same-file-cache', starts: 8, driven: false }

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const siteOf = (kind: Kind): Record<string, string> => kind === 'no-worker'
  ? updateApp({ version: '1.0.0', build: 'A', net: true })
  : workerApp({ kind, version: '1.0.0', build: 'A', net: true })

interface Start {
  readonly opened: boolean
  readonly ran: boolean
  readonly controlled: boolean
  readonly seconds: string
}

/** The one line a start prints; a start that showed nothing says what the tabs were doing. */
async function lineOf (label: string, start: number, shown: Start, tabs: () => Promise<string>): Promise<string> {
  if (shown.opened) return `${label} start ${String(start)}: a document at the address after ${shown.seconds} s, page ${shown.ran ? 'ran' : 'did not run'}, worker ${shown.controlled ? 'controls it' : 'does not control it'}`
  return `${label} start ${String(start)}: nothing at the address after ${shown.seconds} s: ${await tabs()}`
}

/** Installs the site with its first visit, waits until its worker controls the page, and closes the browser on its profile. */
async function installed (rig: Rig, kind: Kind, check: (name: string, pass: boolean) => void): Promise<{ profile: string, launch: Awaited<ReturnType<typeof launchOf>> }> {
  const first = await launchPhase(rig, { names: { 'app.eth': 'a' }, resumeWorkers: true })
  await stubNativeDialogs(first)
  const chrome = findChrome(first)
  await clickAddressBarRetrying(chrome, ADDRESS)
  await answerAccepting(first)
  const loaded = await waitForTab(chrome, { address: SHOWN, title: 'update fixture A' })
  check(`the site loads (${JSON.stringify(loaded.info)})`, loaded.ok)
  check('the tab reloaded as the app', await eventually(async () => await runsAsApp(first, ADDRESS), 30_000))
  check('the first visit pinned the site', await eventually(() => pinOf(first, ORIGIN)?.content?.cid === rig.gateway.roots['a'], 25_000))
  if (kind !== 'no-worker') {
    const controlled = async (): Promise<boolean> => (await pageStateAt(first, ADDRESS))?.controlled === true
    let controls = await eventually(controlled, 20_000)
    if (!controls) {
      // A worker that does not claim the page that registered it controls the next load.
      await reloadFirstTab(first)
      controls = await eventually(controlled, 30_000)
    }
    check('the worker controls the page', controls)
  }
  const profile = profileOf(first)
  const launch = await launchOf(first)
  await closeElectronApp(first, APP_CLOSE_RACE_MS, { keepProfile: true })
  return { profile, launch }
}

/** One start of the browser under the driver, the address typed into the address bar. */
async function drivenStart (rig: Rig, profile: string, label: string, start: number, last: boolean): Promise<Start> {
  const app = await launchPhase(rig, { names: { 'app.eth': 'a' }, reuse: profile, resumeWorkers: true })
  await watchStart(app)
  await stubNativeDialogs(app)
  await clickAddressBarRetrying(findChrome(app), ADDRESS)
  const began = Date.now()
  const opened = await eventually(async () => await tabsShowing(app, ADDRESS) > 0, OPENS_WITHIN_MS)
  const seconds = ((Date.now() - began) / 1000).toFixed(1)
  const ran = opened && await eventually(async () => (await pageStateAt(app, ADDRESS))?.ran === 'A', 15_000)
  const page = opened ? await pageStateAt(app, ADDRESS) : null
  const shown = { opened, ran, controlled: page?.controlled === true, seconds }
  console.log(await lineOf(label, start, shown, async () => await tabsNow(app)))
  const watched = workerWatchNotes(app)
  console.log(`${label} start ${String(start)} workers the watcher saw: ${watched.length === 0 ? 'none' : watched.join(' | ')}`)
  if (!opened) {
    console.log([`${label} start ${String(start)} loading screen: ${await loadingScreenText(app)}`, `${label} start ${String(start)} tabs and workers:`, ...(await startLogOf(app)).map((line) => `  ${line}`), `${label} start ${String(start)} main process:`, ...mainLinesOf(app).map((line) => `  ${line}`)].join('\n'))
  }
  await closeElectronApp(app, APP_CLOSE_RACE_MS, last ? {} : { keepProfile: true })
  return shown
}

/** One start of the browser with nothing driving it, the address on its command line. */
async function undrivenStart (profile: string, launch: Awaited<ReturnType<typeof launchOf>>, label: string, start: number, last: boolean): Promise<Start> {
  const shell = await startUndriven({ profile, env: launch.env, cwd: launch.cwd, args: [HERMETIC_RESOLVER, ADDRESS] })
  try {
    const began = Date.now()
    const opened = await eventually(async () => await tabsShowingUndriven(shell, ADDRESS).then((count) => count > 0, () => false), OPENS_WITHIN_MS)
    const seconds = ((Date.now() - began) / 1000).toFixed(1)
    const ran = opened && await eventually(async () => (await pageStateUndriven(shell, ADDRESS).catch(() => null))?.ran === 'A', 15_000)
    const page = opened ? await pageStateUndriven(shell, ADDRESS).catch(() => null) : null
    const shown = { opened, ran, controlled: page?.controlled === true, seconds }
    console.log(await lineOf(label, start, shown, async () => await tabsNowUndriven(shell).catch((error: unknown) => `tabs unreadable: ${String(error)}`)))
    if (!opened) console.log([`${label} start ${String(start)} main process:`, ...linesWithoutNoise(shell.output()).map((line) => `  ${line}`)].join('\n'))
    return shown
  } finally {
    await shell.stop(last ? {} : { keepProfile: true })
  }
}

/** The install, then `starts` starts of the browser on the profile it left, each of which must show the site within the bound. */
async function startsOf ({ label, kind, starts, driven }: Case): Promise<void> {
  await runPhase(`eth-installed-worker-start-${label}`, async (check) => {
    const rig = await startRig({ a: siteOf(kind) }, { a: 3 })
    try {
      const { profile, launch } = await installed(rig, kind, check)
      for (let start = 1; start <= starts; start += 1) {
        const shown = driven ? await drivenStart(rig, profile, label, start, start === starts) : await undrivenStart(profile, launch, label, start, start === starts)
        check(`${label} start ${String(start)} shows the site within ${String(OPENS_WITHIN_MS / 1000)} s`, shown.opened && shown.ran)
      }
    } finally {
      await rig.close()
    }
  })
}

const budgetOf = ({ starts }: Case): number => INSTALL_BUDGET_MS + starts * START_BUDGET_MS

it('[app:installed-site-opens-at-every-start] S1: 8 starts of the browser, the address typed, on a profile that holds a site with a worker that answers navigations and scripts from a cache it filled', async () => {
  await startsOf(S1)
}, budgetOf(S1))

it('C1: 4 starts of the browser on a profile that holds a site with a worker with no fetch handler', async () => {
  await startsOf(C1)
}, budgetOf(C1))

it('C2: 4 starts of the browser on a profile that holds a site with no worker at all', async () => {
  await startsOf(C2)
}, budgetOf(C2))

it('[app:installed-site-opens-at-every-start] C3: 8 starts of the browser with nothing driving it, the address on its command line, on a profile that holds a site with a worker that answers navigations and scripts from a cache it filled', async () => {
  await startsOf(C3)
}, budgetOf(C3))
