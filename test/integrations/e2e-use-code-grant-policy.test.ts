// What a site that holds only a code grant is served, and what an extension can make of it. The caller filter of `orivon.use` counts a call as the page's when a frame of
// its stack is a script the page loaded from an address, and refuses what an extension's content script can have run: its own frames, and code named after the document
// alone (an inline script the parser read, an inline handler). A script from a `blob:` or a `data:` address carries an address the filter would count as the page's, so a site
// that was let use a standard is served a policy that stops those two, and keeps its own inline script, its external scripts and its workers.
//
// The site is a Web3site with no grant. Its first document runs its own inline script and its own `blob:` and `data:` scripts; once the person has allowed a code, the next
// document of the same origin still runs the inline script, the two other scripts are stopped, and the extension's routes into the page are each refused with no question:
// an inline handler it sets and clicks runs as the document's own code and is answered `denied`, and an inline script, a `blob:` script and a `data:` script it adds never
// reach `orivon.use` as the page. The page's own script still calls `orivon.use` and gets its handle with no question. A `blob:` worker and a `data:` worker that the
// site's own external script starts still run.
//
//   node scripts/build-e2e.mjs && node scripts/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-use-code-grant-policy.test.ts
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { seedExtensions } from '../support/extensions-fixtures.js'
import { answerQuestion, noNativeDialogs, questionGone, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS, visit } from '../support/qa-helpers.js'
import { delay, waitFor } from '../support/smoke-helpers.mjs'
import { askUse, askUseTracked, registerBareSite, startAppServer } from './use-support.js'
import type { AppServer } from './use-support.js'

const SLOT = 'orivon-inline-writer'
const PAGE = { type: 'text/html; charset=utf-8', body: '<!doctype html><title>site</title><script>window.__inlineRan = true</script><body>site</body>' }
/** The site's own external script, which starts one worker from a `blob:` and one from a `data:` address and reports what each did on the document element. */
const WORKER_STARTER = `
  const report = (name, value) => document.documentElement.setAttribute(name, value)
  const start = (name, make) => {
    try {
      const worker = make()
      worker.onmessage = (event) => report(name, String(event.data))
      worker.onerror = () => report(name, 'error')
    } catch (error) { report(name, 'blocked') }
  }
  start('data-site-blob-worker', () => new Worker(URL.createObjectURL(new Blob(['postMessage("ran")'], { type: 'text/javascript' }))))
  start('data-site-data-worker', () => new Worker('data:text/javascript,postMessage("ran")'))
`
const WORKER_PAGE = { type: 'text/html; charset=utf-8', body: '<!doctype html><title>site</title><body>site<script src="/start-workers.js"></script></body>' }
/** The site's own external script, which adds one script from a `blob:` and one from a `data:` address and reports on the document element what each did: `ran`, or `blocked` when the page's policy stopped it. */
const SCRIPT_STARTER = `
  const report = (name, value) => document.documentElement.setAttribute(name, value)
  const add = (name, address) => {
    const script = document.createElement('script')
    script.onload = () => report(name, 'ran')
    script.onerror = () => report(name, 'blocked')
    script.src = address
    document.head.appendChild(script)
  }
  add('data-site-blob-script', URL.createObjectURL(new Blob([''], { type: 'text/javascript' })))
  add('data-site-data-script', 'data:text/javascript,')
`
const SCRIPT_PAGE = { type: 'text/html; charset=utf-8', body: '<!doctype html><title>site</title><body>site<script src="/start-scripts.js"></script></body>' }
/** How long a script that must not run is given to run: the extension's content script starts when the document is idle. */
const ABSENCE_SETTLE_MS = 1_500

let app: ElectronApplication
let chrome: Page
let site: AppServer

beforeAll(async () => {
  const launched = await launchShell({ seedProfile: async (dir: string) => { seedExtensions(dir, [SLOT]) } })
  app = launched.app
  chrome = launched.chrome
  await stubNativeDialogs(app)
  site = await startAppServer({ '/': PAGE, '/inline': PAGE, '/scripts': SCRIPT_PAGE, '/start-scripts.js': { type: 'text/javascript', body: SCRIPT_STARTER }, '/workers': WORKER_PAGE, '/start-workers.js': { type: 'text/javascript', body: WORKER_STARTER } })
}, 120_000)

afterAll(async () => {
  await app.close().catch(() => {})
  await site.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const inlineRan = async (view: Page): Promise<boolean | undefined> => await view.evaluate(() => (window as unknown as { __inlineRan?: boolean }).__inlineRan)
const marker = async (view: Page, name: string): Promise<string | null> => await view.evaluate((attribute) => document.documentElement.getAttribute(attribute), name)

it('[app:code-grant-site-keeps-inline-script-and-refuses-extension-script] a site holding only a code grant keeps its inline script and its workers and loses its blob: and data: scripts, and an extension\'s inline handler, inline script, blob: script and data: script cannot call orivon.use as the page', async () => {
  expect(await waitFor(async () => (await app.evaluate(({ session }) => session.defaultSession.extensions.getAllExtensions().length)) === 1)).toBe(true)
  await registerBareSite(app, site.origin, 'use-policy')

  // Holding nothing, the site's own inline script and its blob: and data: scripts run.
  const first = await visit(app, chrome, `${site.origin}/`)
  expect(await inlineRan(first)).toBe(true)
  const before = await visit(app, chrome, `${site.origin}/scripts`)
  expect(await waitFor(async () => await marker(before, 'data-site-blob-script') === 'ran' && await marker(before, 'data-site-data-script') === 'ran')).toBe(true)

  const asked = askUseTracked(site, before, ['WEB3_SCORE_0_1'])
  await waitQuestion(app)
  await answerQuestion(app, 'Allow on this site')
  expect(await asked.outcome).toMatchObject({ handles: [{ code: 'WEB3_SCORE_0_1' }] })

  // Holding a code grant, the site's next document keeps its own inline script, and the policy stops its blob: and data: scripts.
  // Another address than the visit before the grant: a tab that is already at an address reloads in place, and the view the helper returns is the one being replaced.
  const scripts = await visit(app, chrome, `${site.origin}/scripts?held`)
  expect(await waitFor(async () => await marker(scripts, 'data-site-blob-script') === 'blocked' && await marker(scripts, 'data-site-data-script') === 'blocked')).toBe(true)

  // The extension's inline handler runs in the page as the document's own code and is refused as extension code. Whatever else it adds (an inline script, a blob: script, a data:
  // script) never reaches orivon.use as the page.
  const next = await visit(app, chrome, `${site.origin}/inline`)
  expect(await inlineRan(next)).toBe(true)
  expect(await waitFor(async () => await marker(next, 'data-orivon-isolated-ran') === 'yes')).toBe(true)
  expect(await waitFor(async () => await marker(next, 'data-orivon-handler-use') !== null)).toBe(true)
  expect(await marker(next, 'data-orivon-handler-ran')).toBe('yes')
  expect(await marker(next, 'data-orivon-handler-use')).toBe('denied')
  await delay(ABSENCE_SETTLE_MS)
  for (const route of ['inline', 'blob', 'data']) expect([null, 'denied']).toContain(await marker(next, `data-orivon-${route}-use`))
  expect(await questionGone(app)).toBe(true)

  // The page's own external script is not affected: it uses the standard it was let use, with no question.
  expect(await askUse(site, next, ['WEB3_SCORE_0_1'])).toMatchObject({ handles: [{ code: 'WEB3_SCORE_0_1' }] })
  expect(await questionGone(app)).toBe(true)

  // Workers keep running: a blob: worker and a data: worker started by the site's own external script both answer.
  const workers = await visit(app, chrome, `${site.origin}/workers`)
  expect(await waitFor(async () => await marker(workers, 'data-site-blob-worker') === 'ran' && await marker(workers, 'data-site-data-worker') === 'ran')).toBe(true)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS * 2)
