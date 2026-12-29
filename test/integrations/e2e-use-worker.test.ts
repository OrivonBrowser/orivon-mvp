// `orivon.use` from a Worker of a Web3site, in the real shell. The site's page starts a Worker and serves the Worker's `orivon`
// over a port, as the shim does for a forked child; the Worker asks `orivon.use`, the question opens in the tab exactly as it does
// for the page's own ask, and the Worker is handed a frozen handle with no prototype whose functions it calls through the page.
// The loopback origin is registered as a Web3site through the developer-only hook (it holds no grant).
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-use-worker.test.ts
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { answerQuestion, noNativeDialogs, questionGone, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS, visit } from '../support/qa-helpers.js'
import { delay } from '../support/smoke-helpers.mjs'
import { bundleForApp } from '../node-runtime/pinned-app.js'
import { dismissMissingProviderSheet, leaveBitcoinUnprovided, registerBareSite, startAppServer } from './use-support.js'
import type { AppServer } from './use-support.js'
import type { WorkerAsk, WorkerReply } from './worker-use-worker-entry.js'

const PAGE = { type: 'text/html; charset=utf-8', body: '<!doctype html><title>site</title><body>site<script src="/page.js"></script></body>' }
/** What the Worker asks the score of: no provider is chosen in this run, so any address is answered with no provider and no level. */
const SCORE_ADDRESS = 'example.test'
/** How long a question that must not appear is given to appear. */
const ABSENCE_SETTLE_MS = 600

let app: ElectronApplication
let chrome: Page
let elsewhere: AppServer
let scripts: Record<string, { type: string, body: string }>
const servers: AppServer[] = []

beforeAll(async () => {
  const decoder = new TextDecoder()
  scripts = {
    '/': PAGE,
    '/page.js': { type: 'text/javascript', body: decoder.decode(await bundleForApp('test/integrations/worker-use-page-entry.ts')) },
    '/worker.js': { type: 'text/javascript', body: decoder.decode(await bundleForApp('test/integrations/worker-use-worker-entry.ts')) }
  }
  const launched = await launchShell()
  app = launched.app
  chrome = launched.chrome
  await stubNativeDialogs(app)
  await leaveBitcoinUnprovided(app)
  elsewhere = await startAppServer()
  servers.push(elsewhere)
}, 120_000)

afterAll(async () => {
  await app.close().catch(() => {})
  await Promise.all(servers.map(async (server) => { await server.close() }))
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** A fresh Web3site with a Worker, holding no grant: its own origin, so its answers never reach another test. */
async function newSite (id: string): Promise<{ site: AppServer, view: Page }> {
  const site = await startAppServer(scripts)
  servers.push(site)
  await registerBareSite(app, site.origin, id)
  return { site, view: await visit(app, chrome, `${site.origin}/`) }
}

/** The tab goes to another origin and comes back: the visit has ended, the document is new and so is its Worker. */
async function leaveAndReturn (site: AppServer): Promise<Page> {
  await visit(app, chrome, `${elsewhere.origin}/`)
  return await visit(app, chrome, `${site.origin}/`)
}

/** A request put to the site's Worker; settles when the Worker has answered. */
function toWorker (view: Page, ask: WorkerAsk): { readonly reply: Promise<WorkerReply>, readonly settled: () => boolean } {
  let done = false
  const reply = view.evaluate(async (request) => {
    return await (window as unknown as { __workerUse: { send: (ask: unknown) => Promise<unknown> } }).__workerUse.send(request)
  }, ask).then((answer) => { done = true; return answer as WorkerReply })
  return { reply, settled: () => done }
}

const SCORE_HANDLE = { code: 'WEB3_SCORE_0_1', functions: ['websiteScore'], frozen: true, noPrototype: true, thenable: false }

it('[app:use-from-a-worker] a Worker\'s orivon.use opens the same question in the tab and is handed a frozen handle whose functions answer, and a Worker of the next document is handed it with no question', async () => {
  const { site, view } = await newSite('use-worker')
  const asked = toWorker(view, { use: ['WEB3_SCORE_0_1', 'BTC_NET_0_1'] })
  const panel = await waitQuestion(app)
  await panel.waitForSelector('.q:not(.arming)')
  await delay(ABSENCE_SETTLE_MS)
  // The Worker waits where it is, as the page does, and learns nothing before the answer.
  expect(asked.settled()).toBe(false)
  await answerQuestion(app, 'Allow on this site')
  expect(await asked.reply).toMatchObject({ list: true, listFrozen: true, handles: [SCORE_HANDLE, null] })
  // Nothing provides BTC_NET_0_1, so the sheet that offers to look for one follows the answer; it is a second question, shown
  // when the browser has asked its sources for entries, and the absences below mean something only once it has been dealt with.
  await dismissMissingProviderSheet(app)

  // The handle's function reaches the browser through the page and its answer comes back to the Worker.
  const score = await toWorker(view, { call: { index: 0, name: 'websiteScore', args: [SCORE_ADDRESS] } }).reply
  expect(score).toMatchObject({ value: { provider: null, level: null } })

  // The same ask, again: what was granted is remembered, so no question; one code alone answers one handle.
  expect(await toWorker(view, { use: 'WEB3_SCORE_0_1' }).reply).toMatchObject({ list: false, handles: [SCORE_HANDLE] })
  await delay(ABSENCE_SETTLE_MS)
  expect(await questionGone(app)).toBe(true)

  // The site now holds a code grant: the Worker is a new one, started from the site's own file, and it still gets its handle with no question.
  const next = await leaveAndReturn(site)
  expect(await toWorker(next, { use: ['WEB3_SCORE_0_1'] }).reply).toMatchObject({ list: true, listFrozen: true, handles: [SCORE_HANDLE] })
  expect(await toWorker(next, { call: { index: 0, name: 'websiteScore', args: [SCORE_ADDRESS] } }).reply).toMatchObject({ value: { provider: null, level: null } })
  await delay(ABSENCE_SETTLE_MS)
  expect(await questionGone(app)).toBe(true)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS * 2)

it('[app:use-from-a-worker-refused] Not now rejects a Worker\'s orivon.use with denied and nothing more is asked of the visit; a code not granted is then null', async () => {
  const { view } = await newSite('use-worker-denied')
  const asked = toWorker(view, { use: ['WEB3_SCORE_0_1'] })
  await waitQuestion(app)
  await answerQuestion(app, 'Not now')
  expect(await asked.reply).toMatchObject({ error: 'denied' })

  expect(await toWorker(view, { use: ['WEB3_SCORE_0_1'] }).reply).toMatchObject({ list: true, handles: [null] })
  await delay(ABSENCE_SETTLE_MS)
  expect(await questionGone(app)).toBe(true)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)
