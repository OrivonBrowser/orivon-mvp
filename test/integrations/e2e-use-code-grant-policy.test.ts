// What a site that holds only a code grant is served. The caller filter of `orivon.use` refuses an extension's script only
// together with a page policy that has no 'unsafe-inline', and that policy was served only to a site with an app grant. A site
// that was let use a standard is served it too: an extension's isolated content script that writes an inline script into the
// page does not get it run, so it cannot call `orivon.use` as the page.
//
// The site is a Web3site with no grant. Its first document runs its own inline script; once the person has allowed a code, the
// next document of the same origin does not, the extension's inline script does not run, and the page's own script still calls
// `orivon.use` and gets its handle with no question. A `blob:` worker and a `data:` worker that the site's own external script
// starts still run: the policy stops inline script, not workers.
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
  site = await startAppServer({ '/': PAGE, '/inline': PAGE, '/workers': WORKER_PAGE, '/start-workers.js': { type: 'text/javascript', body: WORKER_STARTER } })
}, 120_000)

afterAll(async () => {
  await app.close().catch(() => {})
  await site.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const inlineRan = async (view: Page): Promise<boolean | undefined> => await view.evaluate(() => (window as unknown as { __inlineRan?: boolean }).__inlineRan)
const marker = async (view: Page, name: string): Promise<string | null> => await view.evaluate((attribute) => document.documentElement.getAttribute(attribute), name)

it('[app:code-grant-site-runs-no-inline-script] a site holding only a code grant is served a policy that stops an extension\'s inline script from calling orivon.use and keeps its workers running', async () => {
  expect(await waitFor(async () => (await app.evaluate(({ session }) => session.defaultSession.extensions.getAllExtensions().length)) === 1)).toBe(true)
  await registerBareSite(app, site.origin, 'use-policy')

  // Holding nothing, the site's own inline script runs.
  const first = await visit(app, chrome, `${site.origin}/`)
  expect(await inlineRan(first)).toBe(true)

  const asked = askUseTracked(site, first, ['WEB3_SCORE_0_1'])
  await waitQuestion(app)
  await answerQuestion(app, 'Allow on this site')
  expect(await asked.outcome).toMatchObject({ handles: [{ code: 'WEB3_SCORE_0_1' }] })

  // Holding a code grant, the site's next document is served without 'unsafe-inline': its own inline script does not run,
  // and neither does the one the extension writes, so that script never reached orivon.use.
  const next = await visit(app, chrome, `${site.origin}/inline`)
  expect(await inlineRan(next)).toBeUndefined()
  expect(await waitFor(async () => await marker(next, 'data-orivon-isolated-ran') === 'yes')).toBe(true)
  await delay(ABSENCE_SETTLE_MS)
  expect(await marker(next, 'data-orivon-inline-ran')).toBeNull()
  expect(await marker(next, 'data-orivon-inline-use')).toBeNull()
  expect(await questionGone(app)).toBe(true)

  // The page's own external script is not affected: it uses the standard it was let use, with no question.
  expect(await askUse(site, next, ['WEB3_SCORE_0_1'])).toMatchObject({ handles: [{ code: 'WEB3_SCORE_0_1' }] })
  expect(await questionGone(app)).toBe(true)

  // Workers keep running: a blob: worker and a data: worker started by the site's own external script both answer.
  const workers = await visit(app, chrome, `${site.origin}/workers`)
  expect(await waitFor(async () => await marker(workers, 'data-site-blob-worker') === 'ran' && await marker(workers, 'data-site-data-worker') === 'ran')).toBe(true)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS * 2)
