// `orivon.pay` from a Worker, in the real shell. The site's page starts a Worker and serves the Worker's `orivon` over a port, as the
// shim does for a thread; the Worker's payment is asked for by the page, so it is bound to the tab and the person's click in it, it draws
// the payment sheet as the page's own call does, and its `done` settles in the Worker as the page's does when the person cancels the sheet.
// An app's forked child runs in a hidden page that is no tab: its payment is answered `unavailable` at once, with no question, no sheet and
// no click borrowed from the app's tab.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-pay-worker.test.ts
import { afterAll, beforeAll, expect, it } from 'vitest'
import { fileURLToPath } from 'node:url'
import type { ElectronApplication, Page } from 'playwright'
import { bundleForApp, serveApp } from '../node-runtime/pinned-app.js'
import { navigateToFixture, waitForPageGlobal } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { confirmGone, pressReject, readConfirm, waitConfirm } from '../support/confirm-support.js'
import { answerQuestion, noNativeDialogs, questionGone, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS, visit } from '../support/qa-helpers.js'
import { delay, waitFor } from '../support/smoke-helpers.mjs'
import type { Manifest } from '../../src/contracts/index.js'
import { click, DENIED_MESSAGE } from './pay-support.js'
import { armWorker, endWorker, heldStatus, tellWorker, waitWorkerReply, workerPayScripts, workerReplies } from './pay-worker-support.js'
import type { WorkerReplyOf } from './pay-worker-support.js'
import { hostOf } from './payments-support.js'
import { registerBareSite, startAppServer } from './use-support.js'
import type { AppServer } from './use-support.js'

/** How long a question or a sheet that must not appear is given to appear. */
const ABSENCE_SETTLE_MS = 600
const PAYMENT_ID = /^pay_[0-9a-f]{32}$/

const APP = 'https://child-pay-e2e.orivon.test'
const APP_TITLE = 'child pay fixture'
const manifest = (id: string, assets: string[]): Manifest => ({ orivonApiVersion: 0, id: `app.orivon.${id}`, name: id, version: '1.0.0', entry: 'index.html', assets, capabilities: { fs: { quotaBytes: 1_048_576 } } })

let app: ElectronApplication
let chrome: Page
let scripts: Awaited<ReturnType<typeof workerPayScripts>>
const servers: AppServer[] = []

beforeAll(async () => {
  scripts = await workerPayScripts()
  const launched = await launchShell()
  app = launched.app
  chrome = launched.chrome
  await stubNativeDialogs(app)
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

/** Runs `childUse.<call>` in the app's tab from the main process, so it reaches the tab whether or not it is the one showing. */
async function inAppTab (call: string): Promise<unknown> {
  return await app.evaluate(async ({ webContents }, request) => {
    const tab = webContents.getAllWebContents().find((contents) => contents.getURL() === request.url)
    if (tab === undefined) throw new Error(`no tab shows ${request.url}`)
    return await tab.executeJavaScript(`globalThis.childUse.${request.call}`)
  }, { url: `${APP}/`, call })
}

/** The click that starts the order, the site's right to ask answered Allow, and the payment sheet drawn for the Worker's call. */
async function startAndAllow (site: AppServer, view: Page): Promise<Page> {
  await click(view)
  const panel = await waitQuestion(app)
  await panel.waitForSelector('.q:not(.arming)')
  expect((await readQuestion(panel)).origin).toContain(new URL(site.origin).host)
  await answerQuestion(app, 'Allow on this site')
  return await drawnSheet(site)
}

/** The payment sheet once it is drawn, past its guard, and naming the site whose page the Worker's call went through. */
async function drawnSheet (site: AppServer): Promise<Page> {
  const sheet = await waitConfirm(app)
  const said = await readConfirm(sheet)
  expect(said.asker).toContain(hostOf(site.origin))
  expect(said.asks).toBe('asks you to pay 25.00 USD')
  return sheet
}

it('[app:pay-from-a-worker] a Worker\'s orivon.pay after the person\'s click asks the site\'s right once, draws the payment sheet, and hands the Worker a handle whose done settles as the page\'s does', async () => {
  const { site, view } = await newSite('pay-worker')
  await armWorker(site, view)
  const sheet = await startAndAllow(site, view)

  const started = await waitWorkerReply(site, view, 'started', 0)
  expect(started.id).toMatch(PAYMENT_ID)
  expect(started).toMatchObject({ done: 'promise', closedIsPromise: true, methods: ['close', 'status'] })
  await tellWorker(site, view, { status: 0 })
  expect((await waitWorkerReply(site, view, 'status', 0)).status).toBe('asking')
  expect((await workerReplies(site, view)).some((reply) => reply.kind === 'ended' || reply.kind === 'closed')).toBe(false)

  await pressReject(sheet)
  const ended = await waitWorkerReply(site, view, 'ended', 0)
  expect(ended).toMatchObject({ error: 'denied', message: DENIED_MESSAGE, errorKeys: ['code', 'name'] })
  await waitWorkerReply(site, view, 'closed', 0)
  expect(await heldStatus(site, view, 0)).toBe('denied')
  expect(await waitFor(async () => await confirmGone(app))).toBe(true)
  expect(await questionGone(app)).toBe(true)

  // The right is held now: the next click goes straight to the sheet.
  await click(view)
  await pressReject(await drawnSheet(site))
  expect(await waitFor(async () => (await workerReplies(site, view)).filter((reply) => reply.kind === 'ended').length === 2)).toBe(true)
  expect((await workerReplies(site, view)).filter((reply) => reply.kind === 'ended').every((reply) => (reply as WorkerReplyOf<'ended'>).error === 'denied')).toBe(true)
  expect(await questionGone(app)).toBe(true)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('[app:pay-from-a-worker] a Worker that never reads done is not harmed when the payment is declined', async () => {
  const { site, view } = await newSite('pay-worker-unread')
  await armWorker(site, view, { read: false })
  const sheet = await startAndAllow(site, view)
  await waitWorkerReply(site, view, 'started', 0)

  await pressReject(sheet)
  await waitWorkerReply(site, view, 'closed', 0)
  expect(await heldStatus(site, view, 0)).toBe('denied')

  // The decline rejected a promise nobody read: it is not an unhandled rejection of the Worker.
  await delay(ABSENCE_SETTLE_MS)
  await tellWorker(site, view, { ping: true })
  expect((await waitWorkerReply(site, view, 'pong')).unhandled).toBe(0)
  expect(await waitFor(async () => await confirmGone(app))).toBe(true)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('[app:pay-from-a-worker] two payments a Worker starts from one click open one sheet, and the second is answered limit', async () => {
  const { site, view } = await newSite('pay-worker-twice')
  await armWorker(site, view, { count: 2 })
  const sheet = await startAndAllow(site, view)

  const refused = await waitWorkerReply(site, view, 'refused')
  expect(refused.code).toBe('limit')
  const started = (await workerReplies(site, view)).filter((reply) => reply.kind === 'started')
  expect(started).toHaveLength(1)

  await pressReject(sheet)
  const ended = await waitWorkerReply(site, view, 'ended', (started[0] as WorkerReplyOf<'started'>).n)
  expect(ended.error).toBe('denied')
  await delay(ABSENCE_SETTLE_MS)
  expect(await confirmGone(app)).toBe(true)
  expect(await questionGone(app)).toBe(true)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('[app:pay-from-a-worker] ending the Worker only lets go of its handle: the sheet stays, pay.status still reports the payment, and no second sheet opens', async () => {
  const { site, view } = await newSite('pay-worker-ended')
  await armWorker(site, view)
  const sheet = await startAndAllow(site, view)
  await waitWorkerReply(site, view, 'started', 0)

  await endWorker(site, view)
  await delay(ABSENCE_SETTLE_MS)
  expect(await heldStatus(site, view, 0)).toBe('asking')
  expect(await confirmGone(app)).toBe(false)
  await drawnSheet(site)

  await pressReject(sheet)
  expect(await waitFor(async () => await heldStatus(site, view, 0) === 'denied')).toBe(true)
  await delay(ABSENCE_SETTLE_MS)
  expect(await confirmGone(app)).toBe(true)
  expect(await questionGone(app)).toBe(true)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('[app:pay-from-a-forked-child] a forked child\'s orivon.pay is answered unavailable at once, with no question and no sheet, though the person clicked in the app\'s tab a moment before', async () => {
  const served = await serveApp(app, APP, manifest('child-pay-e2e', ['app.js', 'ask-child.js']), 'fs', {
    '/index.html': new TextEncoder().encode(`<!doctype html><html><head><title>${APP_TITLE}</title><script src="/app.js"></script></head><body><h1 style="margin:40px">${APP_TITLE}</h1></body></html>`),
    '/app.js': await bundleForApp(fileURLToPath(new URL('./child-use-page-entry.ts', import.meta.url))),
    '/ask-child.js': await bundleForApp(fileURLToPath(new URL('./child-pay-ask-entry.ts', import.meta.url)), 'esm')
  })
  expect(served).toEqual({ granted: true, registered: true })
  const viewA = await navigateToFixture(app, `${APP}/`, APP_TITLE)
  await waitForPageGlobal(viewA, 'childUse')
  expect(await inAppTab('start()')).toBe(true)

  // A click the browser saw in the tab, then the child asks: it is no tab's page and borrows none.
  await viewA.click('h1')
  await inAppTab('go()')
  expect(await waitFor(async () => await inAppTab('outcome()') !== '', 20_000)).toBe(true)
  expect(await inAppTab('outcome()')).toBe('unavailable')
  await delay(ABSENCE_SETTLE_MS)
  expect(await questionGone(app)).toBe(true)
  expect(await noNativeDialogs(app)).toEqual([])
}, 180_000)
