// A browser started on a profile that holds an installed site shows the site, whoever answers its page. A site is installed at a
// `.eth` name and its service worker controls the page; the browser is then closed and started again on the same profile, the
// address typed each time, and every start must show a committed document at the address within a bound. A start that does not
// says what the tabs and the shell's workers did from the moment the address was typed, and what the main process wrote.
// The cases: a worker that answers navigations from a cache it filled (the kind a precache tool writes), a worker with no `fetch`
// handler, and a site with no worker at all.
import { afterAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { findChrome, waitForTab } from '../support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, runPhase, shownOnIpfs } from '../support/e2e-helpers.js'
import { answerAccepting, stubNativeDialogs } from '../support/question-support.js'
import { updateApp } from '../apps/app-update/site.mjs'
import { workerApp } from '../apps/app-update/worker-site.mjs'
import { eventually, launchPhase, pinOf, profileOf, runsAsApp, startRig } from './app-update-support.js'
import { mainLinesOf, pageStateAt, reloadFirstTab, startLogOf, tabsNow, tabsShowing, watchStart } from './installed-worker-start-support.js'

const ORIGIN = 'https://app.eth'
const ADDRESS = `${ORIGIN}/`
const SHOWN = shownOnIpfs(ADDRESS)
/** How long a started browser may take to show the site. */
const OPENS_WITHIN_MS = 60_000
const INSTALL_BUDGET_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 2 + DEFAULT_ACTION_TIMEOUT_MS * 8 + 180_000
const START_BUDGET_MS = OPENS_WITHIN_MS + APP_CLOSE_RACE_MS + ADDRESS_BAR_STABLE_TIMEOUT_MS + 60_000

const CASES = [
  { label: 'S1', kind: 'same-file-cache', starts: 8, what: 'a worker that answers navigations and scripts from a cache it filled' },
  { label: 'C1', kind: 'takes-over', starts: 4, what: 'a worker with no fetch handler' },
  { label: 'C2', kind: 'no-worker', starts: 4, what: 'no worker at all' }
] as const

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const siteOf = (kind: typeof CASES[number]['kind']): Record<string, string> => kind === 'no-worker'
  ? updateApp({ version: '1.0.0', build: 'A', net: true })
  : workerApp({ kind, version: '1.0.0', build: 'A', net: true })

for (const { label, kind, starts, what } of CASES) {
  it(`${label}: ${String(starts)} starts of the browser on a profile that holds a site with ${what}`, async () => {
    await runPhase(`eth-installed-worker-start-${label}`, async (check) => {
      const rig = await startRig({ a: siteOf(kind) }, { a: 3 })
      const rootA = rig.gateway.roots['a']!
      try {
        // The first visit installs the site; with a worker, the worker controls the page before the browser is closed.
        const first = await launchPhase(rig, { names: { 'app.eth': 'a' } })
        await stubNativeDialogs(first)
        const chrome = findChrome(first)
        await clickAddressBarRetrying(chrome, ADDRESS)
        await answerAccepting(first)
        check('the site loads', (await waitForTab(chrome, { address: SHOWN, title: 'update fixture A' })).ok)
        check('the tab reloaded as the app', await eventually(async () => await runsAsApp(first, ADDRESS), 30_000))
        check('the first visit pinned the site', await eventually(() => pinOf(first, ORIGIN)?.content?.cid === rootA, 25_000))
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
        await closeElectronApp(first, APP_CLOSE_RACE_MS, { keepProfile: true })

        for (let start = 1; start <= starts; start += 1) {
          const app = await launchPhase(rig, { names: { 'app.eth': 'a' }, reuse: profile })
          await watchStart(app)
          await stubNativeDialogs(app)
          await clickAddressBarRetrying(findChrome(app), ADDRESS)
          const began = Date.now()
          const opened = await eventually(async () => await tabsShowing(app, ADDRESS) > 0, OPENS_WITHIN_MS)
          const seconds = ((Date.now() - began) / 1000).toFixed(1)
          const ran = opened && await eventually(async () => (await pageStateAt(app, ADDRESS))?.ran === 'A', 15_000)
          const page = opened ? await pageStateAt(app, ADDRESS) : null
          console.log(`${label} start ${String(start)}: ${opened ? `a document at the address after ${seconds} s, page ${ran ? 'ran' : 'did not run'}, worker ${page?.controlled === true ? 'controls it' : 'does not control it'}` : `nothing at the address after ${seconds} s: ${await tabsNow(app)}`}`)
          console.log([`${label} start ${String(start)} tabs and workers:`, ...(await startLogOf(app)).map((line) => `  ${line}`), `${label} start ${String(start)} main process:`, ...mainLinesOf(app).map((line) => `  ${line}`)].join('\n'))
          check(`${label} start ${String(start)} shows the site within ${String(OPENS_WITHIN_MS / 1000)} s`, opened && ran)
          await closeElectronApp(app, APP_CLOSE_RACE_MS, start === starts ? {} : { keepProfile: true })
        }
      } finally {
        await rig.close()
      }
    })
  }, INSTALL_BUDGET_MS + starts * START_BUDGET_MS)
}
