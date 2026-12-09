// An allowed site served from an `ipfs://` address runs where websites run, and a service worker of its own can answer its navigations (an offline-first app does, on every start after the first).
// The page such a worker answers is the app's, so it holds the app's grants. For the IPFS package's address, in the real shell: the app registers its worker on the first page, and from then on a
// reload, another address, Back, a reload with the content source gone and the first page after a restart are answered by the worker and still show `window.orivon` working (a grant-backed call
// succeeds). The promise is core's, held for every allowed site (`test/web3/e2e-allowed-app-worker-answers.test.ts` proves it on a name); this spec reads it for the address the IPFS package serves.
//
// What a page can see of this is `window.orivon.app.grants()`: a document attributed to the origin gets the list, any other is denied, and
// `performance.getEntriesByType('navigation')[0].workerStart`, which is above zero when a worker answered.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/ipfs/e2e/e2e-ipfs-allowed-app-worker.test.ts
import { existsSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { afterAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors, DEFAULT_ACTION_TIMEOUT_MS } from '../../../../test/support/launch-electron.mjs'
import { findChrome, tabIds, waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, runPhase } from '../../../../test/support/e2e-helpers.js'
import { answerQuestion, stubNativeDialogs, waitQuestion } from '../../../../test/support/question-support.js'
import { launchPhase, startRig } from '../../../../test/web3/app-update-support.js'
import type { Rig } from '../../../../test/web3/app-update-support.js'
import { pageValue, pinPath, withDeclaredTree } from '../../../../test/web3/first-visit-support.js'

type Running = Awaited<ReturnType<typeof launchPhase>>

/** The page records how it was answered, whether a worker controls it, what its grants call said and how its own worker's registration ended. */
const APP_SCRIPT = [
  'const note = (name, value) => { document.body.dataset[name] = value }',
  'const nav = performance.getEntriesByType("navigation")[0]',
  'note("app", "ran")',
  'note("via", nav && nav.workerStart > 0 ? "worker" : "network")',
  'note("controlled", navigator.serviceWorker.controller ? "yes" : "no")',
  'if (window.orivon && window.orivon.app) window.orivon.app.grants().then((grants) => { note("grants", "granted:" + grants.map((grant) => grant.capability).join(",")) }, (error) => { note("grants", "rejected:" + (error && error.code)) })',
  'else note("grants", "no-orivon")',
  'navigator.serviceWorker.register("sw.js").then(() => navigator.serviceWorker.ready).then(() => { note("sw", "ready") }, (error) => { note("sw", "failed: " + error) })'
].join('\n')

/** An offline-first worker: it keeps the first page and answers every navigation with it. */
const WORKER_SCRIPT = [
  'self.addEventListener("install", (event) => { event.waitUntil(caches.open("pages").then((cache) => cache.addAll(["/index.html", "/app.js"])).then(() => self.skipWaiting())) })',
  'self.addEventListener("activate", (event) => { event.waitUntil(self.clients.claim()) })',
  'self.addEventListener("fetch", (event) => { if (event.request.mode === "navigate") event.respondWith(caches.match("/index.html").then((kept) => kept || fetch(event.request))) })'
].join('\n')

const files = (name: string, id: string): Record<string, string> => ({
  'index.html': `<!doctype html><meta charset="utf-8"><title>${name}</title><link rel="orivon-manifest" href="/.well-known/orivon.json"><body>${name}<script src="app.js"></script></body>`,
  'app.js': APP_SCRIPT,
  'sw.js': WORKER_SCRIPT,
  '.well-known/orivon.json': JSON.stringify({ orivonApiVersion: 0, id, name, version: '1.0.0', entry: 'index.html', assets: ['app.js', 'sw.js'], capabilities: { fs: { quotaBytes: 1_048_576 } } })
})

interface Facts { readonly marked: boolean, readonly appTab: boolean, readonly app: string | null, readonly via: string | null, readonly controlled: string | null, readonly grants: string | null, readonly sw: string | null, readonly registrations: number | null }

/** What the newest page at `url` recorded about itself, and how many worker registrations its origin holds; null until one answers. */
async function factsOf (app: Running, url: string): Promise<Facts | null> {
  const value = await pageValue(app, url, '(async () => { const d = document.body ? document.body.dataset : {}; return JSON.stringify({ marked: window.__beforeReload === true, appTab: typeof process !== "undefined", app: d.app ?? null, via: d.via ?? null, controlled: d.controlled ?? null, grants: d.grants ?? null, sw: d.sw ?? null, registrations: (await navigator.serviceWorker.getRegistrations()).length }) })()')
  return typeof value === 'string' ? JSON.parse(value) as Facts : null
}

/** Marks the newest page at `url`, so a later read can tell a reloaded page from this one. */
async function markPage (app: Running, url: string): Promise<boolean> {
  return (await pageValue(app, url, 'window.__beforeReload = true; true')) === true
}

async function reloadTab (chrome: ReturnType<typeof findChrome>): Promise<void> {
  const [tab] = await tabIds(chrome) as string[]
  await chrome.evaluate((id: string) => { (window as unknown as { orivonShell: { reload: (tab: string) => void } }).orivonShell.reload(id) }, tab as string)
}

const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 2 + DEFAULT_ACTION_TIMEOUT_MS * 12 + APP_CLOSE_RACE_MS + 240_000

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

async function openFixtureApp (rig: Rig, reuseProfile?: string): Promise<{ app: Running, chrome: ReturnType<typeof findChrome>, userData: string }> {
  // The site's worker answers its pages, so the driver's parked workers are set running on every launch (the first page after a restart is the worker's).
  const app = await launchPhase(rig, { names: {}, resumeWorkers: true, env: { ORIVON_TEST_BACKGROUND_PIN_DELAY_MS: '500' }, ...(reuseProfile === undefined ? {} : { reuse: reuseProfile }) })
  await stubNativeDialogs(app)
  const userData = await app.evaluate(({ app: electronApp }) => electronApp.getPath('userData'))
  return { app, chrome: findChrome(app), userData }
}

it('[app:allowed-app-worker-keeps-grants] keeps the grants of an allowed site served from an ipfs:// address on a page its own service worker answers, on a reload, with its content source gone and after a restart', async () => {
  await runPhase('allowed app worker keeps grants', async (check) => {
    const rig = await startRig({ worker: await withDeclaredTree(files('Worker app', 'allowed.app.worker')) }, {})
    let app: Running | undefined
    let profile: string | undefined
    try {
      const opened = await openFixtureApp(rig)
      app = opened.app
      const running = app
      const { chrome, userData } = opened
      profile = userData
      const root = rig.gateway.roots['worker']!
      const origin = `https://${root}.ipfs.orivon`
      const url = `${origin}/`

      await clickAddressBarRetrying(chrome, `ipfs://${root}`)
      await waitQuestion(running, 60_000)
      await answerQuestion(running, 'Grant all')
      let first = null as Facts | null
      await waitFor(async () => { first = await factsOf(running, url); return first?.app === 'ran' && first.grants === 'granted:fs' && first.sw === 'ready' }, 60_000)
      check(`the first page holds its grants and registers the app's worker (${JSON.stringify(first)})`, first?.grants === 'granted:fs' && first.sw === 'ready' && first.registrations === 1)
      check('the app is pinned', await waitFor(() => existsSync(pinPath(userData, origin)), 60_000))

      check('the page to reload is marked', await markPage(running, url))
      await reloadTab(chrome)
      let second = null as Facts | null
      const answered = await waitFor(async () => { second = await factsOf(running, url); return second !== null && !second.marked && second.app === 'ran' && second.grants !== null }, 60_000)
      check(`the worker answers the reload (${JSON.stringify(second)})`, answered && second?.via === 'worker' && second.controlled === 'yes')
      check(`and the page it answered still holds the app's grants (${JSON.stringify(second)})`, second?.grants === 'granted:fs')

      // Another address the worker answers, and Back to the first: a history navigation builds a new document, which the worker answers too.
      check('the page to leave is marked', await markPage(running, url))
      await pageValue(running, url, 'setTimeout(() => { location.assign("/?next=1") }, 50); true')
      let next = null as Facts | null
      const moved = await waitFor(async () => { next = await factsOf(running, `${url}?next=1`); return next !== null && next.app === 'ran' && next.grants !== null }, 60_000)
      check(`another page the worker answers holds the grants (${JSON.stringify(next)})`, moved && next?.via === 'worker' && next.grants === 'granted:fs')
      await pageValue(running, `${url}?next=1`, 'setTimeout(() => { history.back() }, 50); true')
      let previous = null as Facts | null
      const returned = await waitFor(async () => { previous = await factsOf(running, url); return previous !== null && !previous.marked && previous.app === 'ran' && previous.grants !== null }, 60_000)
      check(`and Back to the first page holds them too (${JSON.stringify(previous)})`, returned && previous?.via === 'worker' && previous.grants === 'granted:fs')

      await rig.gateway.close()
      check('the page to reload is marked again', await markPage(running, url))
      await reloadTab(chrome)
      let offline = null as Facts | null
      const again = await waitFor(async () => { offline = await factsOf(running, url); return offline !== null && !offline.marked && offline.app === 'ran' && offline.grants !== null }, 60_000)
      check(`with its content source gone the worker answers again, with the grants (${JSON.stringify(offline)})`, again && offline?.via === 'worker' && offline.grants === 'granted:fs')

      // A start: the pinned app is served again before any page asks, and the worker the profile kept answers its first page.
      app = undefined
      await closeElectronApp(running, APP_CLOSE_RACE_MS, { keepProfile: true })
      const restarted = await openFixtureApp(rig, userData)
      app = restarted.app
      await clickAddressBarRetrying(restarted.chrome, `ipfs://${root}`)
      let started = null as Facts | null
      const back = await waitFor(async () => { started = await factsOf(restarted.app, url); return started !== null && started.app === 'ran' && started.grants !== null }, 60_000)
      check(`after a restart the worker answers the first page, with the grants (${JSON.stringify(started)})`, back && started?.via === 'worker' && started.controlled === 'yes' && started.grants === 'granted:fs')
    } finally {
      if (app !== undefined) await closeElectronApp(app)
      await rig.close()
      if (profile !== undefined) await rm(profile, { recursive: true, force: true })
    }
  })
}, TEST_TIMEOUT_MS * 2)
