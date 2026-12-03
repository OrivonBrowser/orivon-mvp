// What a site that holds only a code grant is served: exactly what it serves itself. Letting a site use a standard adds no script policy to its next document, so the site's own
// inline script, inline handler, `blob:` and `data:` scripts and workers run as they did before, and its own external script still calls `orivon.use` and gets its handle with no
// question. A policy that stopped inline script would leave a server-rendered dApp blank after the person connected it.
//
// The site is a Web3site with no grant. Its first document runs everything; once the person has allowed a code, the next document of the same origin runs the same things.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-use-code-grant-policy.test.ts
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { answerQuestion, noNativeDialogs, questionGone, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS, visit } from '../support/qa-helpers.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { askUse, askUseTracked, registerBareSite, startAppServer } from './use-support.js'
import type { AppServer } from './use-support.js'

/** An inline script and an inline handler of the document itself, and the site's own external script. */
const PAGE = {
  type: 'text/html; charset=utf-8',
  body: '<!doctype html><title>site</title><script>window.__inlineRan = true</script><body><button id="go" onclick="window.__handlerRan = true">go</button><script src="/start-scripts.js"></script></body>'
}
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
/** The same external script, which starts one worker from a `blob:` and one from a `data:` address and reports what each did. */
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

let app: ElectronApplication
let chrome: Page
let site: AppServer

beforeAll(async () => {
  const launched = await launchShell({})
  app = launched.app
  chrome = launched.chrome
  await stubNativeDialogs(app)
  site = await startAppServer({
    '/': PAGE,
    '/start-scripts.js': { type: 'text/javascript', body: SCRIPT_STARTER },
    '/workers': WORKER_PAGE,
    '/start-workers.js': { type: 'text/javascript', body: WORKER_STARTER }
  })
}, 120_000)

afterAll(async () => {
  await app.close().catch(() => {})
  await site.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const marker = async (view: Page, name: string): Promise<string | null> => await view.evaluate((attribute) => document.documentElement.getAttribute(attribute), name)
const flag = async (view: Page, name: '__inlineRan' | '__handlerRan'): Promise<boolean | undefined> => await view.evaluate((key) => (window as unknown as Record<string, boolean | undefined>)[key], name)

/** Everything a document of the site is expected to run: its inline script, its inline handler once pressed, and the `blob:` and `data:` scripts its external script adds. */
async function runsEverything (view: Page): Promise<boolean> {
  try {
    await view.click('#go')
    return await flag(view, '__inlineRan') === true && await flag(view, '__handlerRan') === true && await marker(view, 'data-site-blob-script') === 'ran' && await marker(view, 'data-site-data-script') === 'ran'
  } catch {
    return false
  }
}

it('[app:code-grant-site-is-served-no-policy] a site holding only a code grant is served nothing of its own: its inline script, inline handler, blob: and data: scripts and workers run, and its own script uses what it was let use', async () => {
  await registerBareSite(app, site.origin, 'use-policy')

  // Holding nothing, the site runs everything.
  const first = await visit(app, chrome, `${site.origin}/`)
  expect(await waitFor(async () => await runsEverything(first))).toBe(true)

  const asked = askUseTracked(site, first, ['WEB3_SCORE_0_1'])
  await waitQuestion(app)
  await answerQuestion(app, 'Allow on this site')
  expect(await asked.outcome).toMatchObject({ handles: [{ code: 'WEB3_SCORE_0_1' }] })

  // Holding a code grant, the site's next document runs the same things. Another address than the visit before the grant: a tab that is already at an address reloads in place,
  // and the view the helper returns is the one being replaced.
  const next = await visit(app, chrome, `${site.origin}/?held`)
  expect(await waitFor(async () => await runsEverything(next))).toBe(true)

  // Its own external script is not affected: it uses the standard it was let use, with no question.
  expect(await askUse(site, next, ['WEB3_SCORE_0_1'])).toMatchObject({ handles: [{ code: 'WEB3_SCORE_0_1' }] })
  expect(await questionGone(app)).toBe(true)

  // Workers run: a blob: worker and a data: worker started by the site's own external script both answer.
  const workers = await visit(app, chrome, `${site.origin}/workers`)
  expect(await waitFor(async () => await marker(workers, 'data-site-blob-worker') === 'ran' && await marker(workers, 'data-site-data-worker') === 'ran')).toBe(true)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS * 2)
