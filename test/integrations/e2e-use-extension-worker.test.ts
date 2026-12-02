// A Worker an extension's content script starts on a Web3site's page. The content script runs in an isolated world, but a Worker it
// constructs belongs to the page's origin, so one from a `blob:` address and one from a `data:` address are startable by extension
// code on a site whose policy keeps workers running. What this spec holds is what such a Worker is handed: no `orivon`, and so
// no `orivon.use` and no handle. A Worker gets `orivon` only over a port the page's own code serves it, and an extension's script
// cannot reach a port the page holds. The page's own `blob:` Worker, on the same document, still gets its handle.
//
// The extension's workers are read twice: on a document of a site that holds nothing, and on the next document of the site once
// it has been let use a code, which is served the script policy that stops `blob:` and `data:` scripts and keeps inline script and workers.
//
//   node scripts/build-e2e.mjs && node scripts/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-use-extension-worker.test.ts
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { seedExtensions } from '../support/extensions-fixtures.js'
import { answerQuestion, noNativeDialogs, questionGone, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS, visit } from '../support/qa-helpers.js'
import { delay, waitFor } from '../support/smoke-helpers.mjs'
import { bundleForApp } from '../node-runtime/pinned-app.js'
import { registerBareSite, startAppServer } from './use-support.js'
import type { AppServer } from './use-support.js'
import type { WorkerAsk, WorkerReply } from './worker-use-worker-entry.js'

const SLOT = 'orivon-worker-starter'
const PAGE = { type: 'text/html; charset=utf-8', body: '<!doctype html><title>site</title><body>site<script>window.__inlineRan = true</script><script src="/page.js"></script></body>' }
const SCORE_HANDLE = { code: 'WEB3_SCORE_0_1', functions: ['websiteScore'], frozen: true, noPrototype: true, thenable: false }
/** How long a question that must not appear is given to appear. */
const ABSENCE_SETTLE_MS = 1_000

/** What an extension's Worker reported of itself, parsed from the document element's dataset. */
interface Seen { readonly orivon: string, readonly selfOrivon: string, readonly names: readonly string[], readonly symbols: readonly string[], readonly origin: string, readonly frame: string, readonly use?: string }

let app: ElectronApplication
let chrome: Page
let elsewhere: AppServer
let site: AppServer

beforeAll(async () => {
  const decoder = new TextDecoder()
  const launched = await launchShell({ seedProfile: async (dir: string) => { seedExtensions(dir, [SLOT]) } })
  app = launched.app
  chrome = launched.chrome
  await stubNativeDialogs(app)
  elsewhere = await startAppServer()
  site = await startAppServer({
    '/': PAGE,
    '/ext-workers': PAGE,
    '/page.js': { type: 'text/javascript', body: decoder.decode(await bundleForApp('test/integrations/extension-worker-page-entry.ts')) },
    '/worker.js': { type: 'text/javascript', body: decoder.decode(await bundleForApp('test/integrations/worker-use-worker-entry.ts')) }
  })
}, 120_000)

afterAll(async () => {
  await app.close().catch(() => {})
  await Promise.all([elsewhere.close(), site.close()])
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const marker = async (view: Page, name: string): Promise<string | null> => await view.evaluate((attribute) => document.documentElement.getAttribute(attribute), name)

/** What the extension's `blob:` or `data:` Worker reported, once it has: `blocked` or `error` when it never started. */
async function extensionWorker (view: Page, kind: 'blob' | 'data'): Promise<Seen | 'blocked' | 'error'> {
  const name = `data-orivon-ext-${kind}-worker`
  expect(await waitFor(async () => await marker(view, name) !== null)).toBe(true)
  const text = await marker(view, name) as string
  return text === 'blocked' || text === 'error' ? text : JSON.parse(text) as Seen
}

/** A request put to the page's own Worker; settles when the Worker has answered. */
function toPageWorker (view: Page, ask: WorkerAsk): { readonly reply: Promise<WorkerReply>, readonly settled: () => boolean } {
  let done = false
  const reply = view.evaluate(async (request) => {
    return await (window as unknown as { __workerUse: { send: (ask: unknown) => Promise<unknown> } }).__workerUse.send(request)
  }, ask).then((answer) => { done = true; return answer as WorkerReply })
  return { reply, settled: () => done }
}

/** A new document of the site with the extension's workers started on it: the tab goes to another origin and comes back, so the visit has ended. */
async function openExtWorkers (): Promise<Page> {
  await visit(app, chrome, `${elsewhere.origin}/`)
  const view = await visit(app, chrome, `${site.origin}/ext-workers`)
  expect(await waitFor(async () => await marker(view, 'data-orivon-worker-isolated-ran') === 'yes')).toBe(true)
  return view
}

/**
 * What a Worker the extension started is, on a document of the site: it runs, in the site's own origin when it came from a `blob:`
 * address (so its script reads to the caller filter of `window.orivon` as the page's, by address) and in an opaque origin when it
 * came from a `data:` one, and in neither is there a global named for `orivon`.
 */
async function expectNoOrivon (view: Page): Promise<void> {
  const blob = await extensionWorker(view, 'blob')
  expect(blob, 'the blob: Worker the extension started').toMatchObject({ orivon: 'undefined', selfOrivon: 'undefined', names: [], symbols: [], origin: site.origin })
  expect((blob as Seen).frame).toMatch(/^blob:http:\/\/127\.0\.0\.1:/)
  const data = await extensionWorker(view, 'data')
  expect(data, 'the data: Worker the extension started').toMatchObject({ orivon: 'undefined', selfOrivon: 'undefined', names: [], symbols: [], origin: 'null' })
  expect((data as Seen).frame).toMatch(/^data:/)
  expect((blob as Seen).use).toBeUndefined()
  expect((data as Seen).use).toBeUndefined()
}

it('[app:extension-worker-gets-no-orivon] a blob: or data: Worker an extension\'s content script starts on a Web3site is handed no orivon, with or without a code grant, while the page\'s own blob: Worker is handed its handle', async () => {
  expect(await waitFor(async () => (await app.evaluate(({ session }) => session.defaultSession.extensions.getAllExtensions().length)) === 1)).toBe(true)
  await registerBareSite(app, site.origin, 'use-extension-worker')

  // Holding nothing: the extension's workers start, run and find no orivon in their scope.
  const first = await openExtWorkers()
  expect(await first.evaluate(() => (window as unknown as { __inlineRan?: boolean }).__inlineRan)).toBe(true)
  await expectNoOrivon(first)
  expect(await questionGone(app)).toBe(true)

  // The page's own blob: Worker asks, the person allows, and it is handed the handle.
  const asked = toPageWorker(first, { use: ['WEB3_SCORE_0_1'] })
  await waitQuestion(app)
  await answerQuestion(app, 'Allow on this site')
  expect(await asked.reply).toMatchObject({ list: true, handles: [SCORE_HANDLE] })

  // Holding a code grant: the next document is served the script policy that keeps workers, and the extension's workers are
  // still no better off. The page's own Worker gets its handle with no question, from a document that also holds theirs.
  const next = await openExtWorkers()
  expect(await next.evaluate(() => (window as unknown as { __inlineRan?: boolean }).__inlineRan), 'the script policy of a code grant keeps the site\'s own inline script').toBe(true)
  await expectNoOrivon(next)
  await delay(ABSENCE_SETTLE_MS)
  expect(await questionGone(app)).toBe(true)
  expect(await toPageWorker(next, { use: ['WEB3_SCORE_0_1'] }).reply).toMatchObject({ list: true, handles: [SCORE_HANDLE] })
  expect(await toPageWorker(next, { call: { index: 0, name: 'websiteScore', args: ['ipfs://bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'] } }).reply).toMatchObject({ value: { provider: null, level: null } })
  expect(await questionGone(app)).toBe(true)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS * 2)
