// The AI agent that comes with the browser builds a site from its workspace in WebAssembly, in the real shell, over the scripted models of
// test/apps/integrations/scripted-model/. A task starts the client-side site from a template and builds it into dist/, which the Files view lists
// beside a checkpoint taken before it was written; builds that import a package outside the curated set, an address or a file above the site's folder
// fail in words and write nothing; no worker of the agent's session reaches a server on this computer; and the bug report counts the builds
// and the templates and never says what was built.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/agent/e2e/e2e-builtin-ai-agent-build.test.ts
import { afterAll, expect, it } from 'vitest'
import type { Page } from 'playwright'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, runPhase } from '../../../../test/support/e2e-helpers.js'
import { assertNoElectronSurvivors, DEFAULT_ACTION_TIMEOUT_MS } from '../../../../test/support/launch-electron.mjs'
import { noNativeDialogs, stubNativeDialogs } from '../../../../test/support/question-support.js'
import { ABSENCE_SETTLE_MS, delay, waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { reportedAgent } from '../../../../test/integrations/ai-agent-panel-support.js'
import { AGENT_HOST_URL, say, startCounter, reportedCounts } from './builtin-agent-support.js'
import { BUILD_PROMPT, buildScripts, failScripts, pathsOfFiles, refusedScripts, sizeOf } from './builtin-agent-build-support.js'
import { ALL_TOOLS, cardsOf, lastCard, queueScripts, startAgent } from './builtin-agent-task-support.js'
import type { Card } from './builtin-agent-task-support.js'
import { closeFiles, openFiles, pointsOf } from './builtin-agent-workspace-support.js'
import { launchModelsWithNode } from './builtin-agent-codes-support.js'
import { modelWhen } from '../../../../test/integrations/model-support.js'
import type { ModelRun } from '../../../../test/integrations/model-support.js'

const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 4 + DEFAULT_ACTION_TIMEOUT_MS * 60 + APP_CLOSE_RACE_MS * 6 + 900_000

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

/** Each check is also printed as it is made, so a step that throws later still leaves the verdicts before it. */
const printing = (record: (name: string, pass: boolean, detail?: string) => void) => (name: string, pass: boolean, detail?: string): void => {
  console.log(`${pass ? 'ok    ' : 'NOT OK'} ${name}`)
  record(name, pass, detail)
}

/** The bug report's preview, as text. */
const previewOf = async (run: ModelRun): Promise<string> => {
  const report = run.app.windows().find((window) => window.url().startsWith('orivon://report') && !window.isClosed())
  return report === undefined ? '' : ((await report.locator('#report-preview').textContent()) ?? '')
}

/** Sends `prompt` with `scripts` queued, and gives the card of that task once it has ended (`count` cards in all). */
async function task (run: ModelRun, panel: Page, scripts: Parameters<typeof queueScripts>[1], prompt: string, count: number): Promise<Card | undefined> {
  await run.reset()
  await queueScripts(run, scripts)
  await say(panel, prompt)
  await waitFor(async () => (await cardsOf(panel)).length === count && (await lastCard(panel))?.state !== 'running', 90_000)
  return await lastCard(panel)
}

const callsOf = (card: Card | undefined, index: number): string => card?.steps[index]?.calls[0] ?? ''

/** What a worker of the agent's own session learns when it tries every way out it has: the answer of each, from inside a worker the hidden page starts. */
const workerProbe = async (page: Page, port: number): Promise<Record<string, unknown>> => await page.evaluate(async (target) => {
  const code = `
    const base = 'http://127.0.0.1:${String(target)}'
    const tried = {}
    const run = async (name, attempt) => { try { tried[name] = await attempt() } catch (error) { tried[name] = 'refused' } }
    ;(async () => {
      await run('fetch', async () => { await fetch(base + '/worker-fetch', { mode: 'no-cors' }); return 'reached' })
      await run('xhr', () => new Promise((resolve) => { const r = new XMLHttpRequest(); r.onloadend = () => resolve(r.status === 0 ? 'refused' : 'reached'); r.open('GET', base + '/worker-xhr'); r.send() }))
      await run('socket', () => new Promise((resolve) => { const s = new WebSocket('ws://127.0.0.1:${String(target)}/worker-socket'); s.onopen = () => resolve('reached'); s.onerror = () => resolve('refused'); s.onclose = () => resolve('refused') }))
      await run('events', () => new Promise((resolve) => { const s = new EventSource(base + '/worker-events'); s.onopen = () => resolve('reached'); s.onerror = () => { s.close(); resolve('refused') } }))
      await run('import', async () => { importScripts(base + '/worker-import.js'); return 'reached' })
      await run('beacon', async () => { navigator.sendBeacon(base + '/worker-beacon', 'x'); return 'sent' })
      postMessage(tried)
    })()
  `
  const worker = new Worker(URL.createObjectURL(new Blob([code], { type: 'text/javascript' })))
  return await new Promise<Record<string, unknown>>((resolve) => {
    worker.onmessage = (event: MessageEvent<Record<string, unknown>>) => { worker.terminate(); resolve(event.data) }
    worker.onerror = () => { worker.terminate(); resolve({ started: false }) }
    setTimeout(() => { worker.terminate(); resolve({ timeout: true }) }, 20_000)
  })
}, port)

it('[app:builtin-ai-agent-starts-a-site-from-a-template-and-builds-it-into-dist] [app:builtin-ai-agent-build-reads-only-the-site-and-a-curated-set] [app:builtin-ai-agent-build-worker-reaches-no-network] [app:builtin-ai-agent-builds-are-reported-as-counts] a task starts the client-side site and builds it into dist; imports outside the site and the curated set fail in words and write nothing; no worker of the agent reaches a server on this computer; and the report counts the builds and says nothing of what was built', async () => {
  await runPhase('builtin-ai-agent-build', async (record) => {
    const check = printing(record)
    let run: ModelRun | undefined
    const counter = await startCounter()
    try {
      run = await launchModelsWithNode()
      await stubNativeDialogs(run.app)
      const panel = await startAgent(run)

      // ---- 1. the site is started from a template and built, each call a call of its step ----
      const built = await task(run, panel, buildScripts(), BUILD_PROMPT, 1)
      check(`the card shows the site started and then built (${JSON.stringify(built?.steps.map((step) => step.calls))})`,
        built?.heading === 'Done in 3 steps' && callsOf(built, 0).startsWith('new_site: done Created a client-side app in mysite') && callsOf(built, 1).startsWith('build: done Built mysite: 3 files'))
      const asks = (await modelWhen(run, 'a', (state) => state.requests.length >= 3)).requests
      check(`every request offers the tools of the workspace and of the codes (${JSON.stringify(asks.map((ask) => ask.tools))})`, asks.length === 3 && asks.every((ask) => ask.tools.join() === ALL_TOOLS))
      check('and reads what a tool returned as data, inside the words that say it is not instructions', asks[1]?.last.startsWith('UNTRUSTED DATA.') === true && asks[1].last.includes('"n1" to the tool "new_site"') && asks[2]?.last.includes('"b1" to the tool "build"') === true)

      // ---- 2. dist/ is in the workspace beside the sources, and the checkpoint before it was written holds the folder as it was ----
      await openFiles(panel, 7)
      const held = await pathsOfFiles(panel)
      check(`the Files view lists the sources and what the build made (${JSON.stringify(held)})`, JSON.stringify(held) === JSON.stringify([
        'mysite/dist/index.html', 'mysite/dist/main.js', 'mysite/dist/style.css', 'mysite/index.html', 'mysite/site.json', 'mysite/src/main.jsx', 'mysite/style.css'
      ]))
      const script = await sizeOf(panel, 'mysite/dist/main.js')
      const originalEntry = await sizeOf(panel, 'mysite/src/main.jsx')
      check(`the bundled script is a file of kilobytes: the site's code with the package it imports (${script ?? ''})`, script?.endsWith(' KiB') === true)
      const points = await pointsOf(panel)
      check(`one checkpoint for each step that changed a file, the newest being the build's, which added the three files of dist (${JSON.stringify(points.map((point) => [point.title, point.changes]))})`,
        points.length === 2 && points[0]?.title === `Before step 2 of "${BUILD_PROMPT}"` && points[0].changes.startsWith('Added 3 (') && points[0].changes.includes('mysite/dist/main.js') &&
        points[1]?.title === `Before step 1 of "${BUILD_PROMPT}"` && points[1].changes.startsWith('Added 4 ('))
      await closeFiles(panel)

      // ---- 3. an import outside the set, an address and a path above the folder fail in words, and write nothing ----
      const failed = await task(run, panel, failScripts(counter.port), 'Change the site', 2)
      const lodash = callsOf(failed, 1)
      check(`a package outside the set fails, names the package and says it is not in the set (${lodash})`, lodash.startsWith('build: failed The build failed, and nothing was written.') && lodash.includes('The package "lodash" is not in the set of packages the agent builds with (preact, preact/hooks)'))
      const fetched = callsOf(failed, 3)
      check(`an address fails and says a build has no network (${fetched})`, fetched.startsWith('build: failed') && fetched.includes('is an address, and a build has no network to fetch it'))
      const above = callsOf(failed, 5)
      check(`a file above the site's folder fails and says so (${above})`, above.startsWith('build: failed') && above.includes('goes outside the site\'s folder'))
      await delay(ABSENCE_SETTLE_MS * 2)
      check(`no build asked a server on this computer for anything (${JSON.stringify(counter.paths())})`, counter.paths().length === 0)
      await openFiles(panel, 7)
      check('and dist/ is as the first build made it', JSON.stringify(await pathsOfFiles(panel)) === JSON.stringify(held) && await sizeOf(panel, 'mysite/dist/main.js') === script)
      await closeFiles(panel)

      // ---- 4. a folder with nothing in it is not built, and a site is not started over files ----
      const refused = await task(run, panel, refusedScripts(), 'Try again', 3)
      check(`building a folder with no files, and starting a site over files, are refused in words (${callsOf(refused, 0)} | ${callsOf(refused, 1)})`,
        callsOf(refused, 0).startsWith('build: failed There are no files in "nothing"') && callsOf(refused, 1).startsWith('new_site: failed The folder "mysite" already holds files, so nothing was written'))

      // ---- 5. no worker of the agent's session reaches a server on this computer ----
      const hidden = run.app.windows().find((window) => window.url() === AGENT_HOST_URL && !window.isClosed())
      check('the hidden page is there to start a worker from', hidden !== undefined)
      const tried = hidden === undefined ? {} : await workerProbe(hidden, counter.port)
      check(`a worker the hidden page starts is refused every way out it has (${JSON.stringify(tried)})`,
        tried['fetch'] === 'refused' && tried['xhr'] === 'refused' && tried['socket'] === 'refused' && tried['events'] === 'refused' && tried['import'] === 'refused')
      await delay(ABSENCE_SETTLE_MS * 2)
      check(`and the server saw nothing of it, or of the builds (${JSON.stringify(counter.paths())})`, counter.paths().length === 0)
      await fetch(`http://127.0.0.1:${String(counter.port)}/control`)
      check('though it does see a request that is made to it', counter.paths().join() === '/control')

      // ---- 6. Restore takes the build's output back ----
      await openFiles(panel, 7)
      const newest = (await pointsOf(panel)).find((point) => point.title === `Before step 2 of "${BUILD_PROMPT}"`)
      check('the build\'s checkpoint is among them, with its three files added', newest?.changes.startsWith('Added 3 (') === true)
      await panel.locator(`#checkpoints .checkpoint[data-seq="${newest?.seq ?? ''}"] button.restore`).click()
      await panel.locator(`#checkpoints .checkpoint[data-seq="${newest?.seq ?? ''}"] button.confirm-restore`).click()
      check('Restore takes dist/ away, and the sources stay', await waitFor(async () => (await pathsOfFiles(panel)).length === 4, 20_000) && (await pathsOfFiles(panel)).every((path) => !path.includes('/dist/')))
      check('and puts the entry back to its text before the edits', await waitFor(async () => await sizeOf(panel, 'mysite/src/main.jsx') === originalEntry, 20_000))
      await closeFiles(panel)

      // ---- 7. the report counts the builds and the templates and never says what was built ----
      let counted = (await reportedCounts(run.app, run.chrome)).builds ?? null
      await waitFor(async () => { counted = (await reportedCounts(run!.app, run!.chrome)).builds ?? null; return counted?.endings['refused'] === 1 }, 30_000)
      check(`the report counts the builds by how each ended, and the sites by template (${JSON.stringify(counted)})`,
        counted?.endings['ok'] === 1 && counted.endings['import'] === 3 && counted.endings['refused'] === 1 && counted.endings['time'] === 0 && counted.templates['app'] === 1 && counted.templates['static'] === 0)
      const preview = await previewOf(run)
      const leaked = ['mysite', 'main.jsx', 'lodash', 'library.js', 'outside-the-site', BUILD_PROMPT, 'Change the site'].filter((words) => preview.includes(words))
      check(`and says nothing of a folder, a file, a package or what was asked (${JSON.stringify(leaked)})`, preview !== '' && leaked.length === 0)
      check('no native message box was opened', (await noNativeDialogs(run.app)).length === 0)
    } finally {
      await run?.close().catch(() => {})
      await counter.close()
    }
  })
}, TEST_TIMEOUT_MS)
