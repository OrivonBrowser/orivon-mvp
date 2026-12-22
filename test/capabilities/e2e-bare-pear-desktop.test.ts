// A Pear desktop app built by the SDK, end to end in the real shell: the page asks its main process (run by the shim) for the
// Bare worker, the person allows it, the worker joins a Hyperswarm topic on a HyperDHT testnet of this machine, and it talks
// with a native peer that runs outside Orivon (pear-desktop-peer.mjs). Closing the tab ends the worker.
//
// OPT-IN: the app is built outside this repository, from the SDK's `pear-desktop` template. Skipped unless both variables name
// its folders:
//   ORIVON_PEAR_DESKTOP_APP      the built output (`orivon-sdk build` writes it as `dist-orivon/`)
//   ORIVON_PEAR_DESKTOP_MODULES  the template's installed dependencies (`node_modules/`), which the native peer loads
//
// RUN THIS WITH:
//   node scripts/build/fetch-bare-runtime.mjs && node scripts/build/build-e2e.mjs
//   ORIVON_PEAR_DESKTOP_APP=<app>/dist-orivon ORIVON_PEAR_DESKTOP_MODULES=<app>/node_modules \
//     node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/capabilities/e2e-bare-pear-desktop.test.ts
import { spawn } from 'node:child_process'
import type { ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { extname, join, normalize, sep } from 'node:path'
import { createInterface } from 'node:readline'
import type { ElectronApplication } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors, DEFAULT_ACTION_TIMEOUT_MS, mainOutput } from '../support/launch-electron.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, killChild, runPhase, waitForAddressBarStable } from '../support/e2e-helpers.js'
import { launchShell, startServer } from '../support/qa-helpers.js'
import type { FixtureServer } from '../support/qa-helpers.js'
import { answerAccepting, noNativeDialogs, questionGone, readQuestion, stubNativeDialogs } from '../support/question-support.js'
import { tabIds, waitFor } from '../support/smoke-helpers.mjs'
import { BARE_WORKER_QUESTION_TITLE } from '../../src/main/consent/bare-worker-words.js'
import { allowLabel, bareRunning, bareUnder, goneWithin, onlyWorker, pointAtAllow, pressAt, readBareReport, waitForWorkerQuestion } from './bare-worker-support.js'

const APP = process.env['ORIVON_PEAR_DESKTOP_APP']
const MODULES = process.env['ORIVON_PEAR_DESKTOP_MODULES']
const ENABLED = APP !== undefined && MODULES !== undefined && existsSync(join(APP, 'index.html')) && existsSync(MODULES)
if (!ENABLED) console.log('e2e-bare-pear-desktop skipped: set ORIVON_PEAR_DESKTOP_APP to the built pear-desktop template (dist-orivon) and ORIVON_PEAR_DESKTOP_MODULES to its node_modules')

const PEER_SCRIPT = join(process.cwd(), 'test', 'capabilities', 'pear-desktop-peer.mjs')
/** How long the DHT, on this machine, has to bring two peers together, and to notice one is gone. */
const NETWORK_MS = 90_000
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS + DEFAULT_ACTION_TIMEOUT_MS * 5 + NETWORK_MS * 4 + APP_CLOSE_RACE_MS
const MIME: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.cjs': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png' }

afterAll(async () => {
  if (ENABLED) expect(await assertNoElectronSurvivors()).toEqual([])
})

/** The built folder on a loopback address, a port the system picks. */
async function serveFolder (root: string): Promise<FixtureServer> {
  return await startServer((request, response) => {
    const path = decodeURIComponent(new URL(request.url ?? '/', 'http://127.0.0.1').pathname)
    const file = normalize(join(root, path.endsWith('/') ? `${path}index.html` : path))
    const notFound = (): void => { response.statusCode = 404; response.end('not found') }
    if (!file.startsWith(`${normalize(root)}${sep}`)) { notFound(); return }
    readFile(file).then((body) => {
      response.setHeader('content-type', MIME[extname(file)] ?? 'application/octet-stream')
      response.end(body)
    }, notFound)
  })
}

interface PeerEvent { type: string, bootstrap?: string, topic?: string, id?: string, joined?: boolean, peers?: number, from?: string, text?: string }

interface NativePeer {
  readonly events: PeerEvent[]
  readonly child: ChildProcess
  send (command: Record<string, string>): void
  next (matches: (event: PeerEvent) => boolean, ms?: number): Promise<PeerEvent | undefined>
}

function startPeer (modules: string): NativePeer {
  const child = spawn(process.env['ORIVON_PEAR_DESKTOP_NODE'] ?? 'node', [PEER_SCRIPT, modules, String(TEST_TIMEOUT_MS)], { stdio: ['pipe', 'pipe', 'pipe'] })
  const events: PeerEvent[] = []
  createInterface({ input: child.stdout }).on('line', (line) => { events.push(JSON.parse(line) as PeerEvent) })
  createInterface({ input: child.stderr }).on('line', (line) => { events.push({ type: 'stderr', text: line }) })
  return {
    events,
    child,
    send: (command) => { child.stdin.write(`${JSON.stringify(command)}\n`) },
    next: async (matches, ms = NETWORK_MS) => {
      await waitFor(() => events.some(matches), ms)
      return events.find(matches)
    }
  }
}

interface Shown { status: string, count: string, peers: string[], mine: string[] }

/** What the app's page shows now, or null while no page at `url` answers. */
async function shown (app: ElectronApplication, url: string): Promise<Shown | null> {
  return await app.evaluate(async ({ webContents }, address) => {
    const newest = webContents.getAllWebContents().filter((contents) => !contents.isDestroyed() && contents.getURL() === address).sort((a, b) => b.id - a.id)[0]
    if (newest === undefined) return null
    try {
      return await Promise.race([
        newest.executeJavaScript(`({
          status: document.getElementById('status')?.textContent ?? '',
          count: document.getElementById('peers')?.textContent ?? '',
          peers: [...document.querySelectorAll('#messages li.peer')].map((item) => item.textContent),
          mine: [...document.querySelectorAll('#messages li.you')].map((item) => item.textContent)
        })`) as Promise<Shown>,
        new Promise<null>((resolve) => setTimeout(() => { resolve(null) }, 2_500))
      ])
    } catch {
      return null
    }
  }, url).catch(() => null)
}

async function waitShown (app: ElectronApplication, url: string, matches: (page: Shown) => boolean, ms = NETWORK_MS): Promise<{ found: boolean, page: Shown | null }> {
  let page: Shown | null = null
  const found = await waitFor(async () => { page = await shown(app, url); return page !== null && matches(page) }, ms)
  return { found, page }
}

it.skipIf(!ENABLED)('a Pear desktop app built by the SDK starts its Bare worker once allowed, exchanges lines with a native peer on a local DHT, and closing its tab ends the worker', async () => {
  await runPhase('bare-pear-desktop', async (check) => {
    const served = await serveFolder(APP as string)
    const peer = startPeer(MODULES as string)
    const { app, chrome } = await launchShell()
    try {
      const testnet = await peer.next((event) => event.type === 'testnet', 30_000)
      check(`the testnet of this machine is up (${JSON.stringify(testnet ?? peer.events)})`, testnet?.bootstrap?.startsWith('127.0.0.1:') === true)
      const topicName = `orivon-e2e-${String(process.pid)}-${String(Date.now())}`
      const url = `${served.origin}/?topic=${topicName}&bootstrap=${testnet?.bootstrap ?? ''}`
      // The native peer is there first, so the worker meets it while it is still joining.
      peer.send({ type: 'join', topic: topicName })
      const joined = await peer.next((event) => event.type === 'joined')
      const rootPid = app.process().pid as number

      // 1. The page asks for its worker: the highest warning level, and two presses.
      await stubNativeDialogs(app)
      await waitForAddressBarStable(chrome)
      await clickAddressBarRetrying(chrome, url)
      await answerAccepting(app)
      const panel = await waitForWorkerQuestion(app)
      const said = await readQuestion(panel)
      const band = (await panel.locator('.q-risk-band').allTextContents()).join('|')
      check(`the question is at the highest warning level (${JSON.stringify({ band, title: said.title, detail: said.detail })})`, said.warning && band === 'Highest risk' && said.title === BARE_WORKER_QUESTION_TITLE)
      const at = await pointAtAllow(panel)
      await pressAt(panel, at, 1)
      check('one press does not allow', await waitFor(async () => (await allowLabel(panel)) === 'Press again', 5_000) && (await bareUnder(rootPid)).length === 0)
      check('the window for the second press lapses', await waitFor(async () => (await allowLabel(panel)) !== 'Press again', 5_000))
      await pressAt(panel, at, 2)
      check('two presses allow, and the question is gone', await waitFor(() => questionGone(app), 5_000))

      // 2. The worker joins the topic on the testnet the page's address names.
      const ready = await waitShown(app, url, (page) => page.status.startsWith('Ready as '))
      const announced = /^Ready as ([0-9a-f]{8}), on the topic ([0-9a-f]{8})$/.exec(ready.page?.status ?? '')
      check(`the page says the worker is ready (${JSON.stringify(ready.page)})`, ready.found && announced !== null)
      const worker = onlyWorker(await readBareReport(app, chrome))
      check(`the report names the worker, a bare process under the shell (${JSON.stringify(worker)})`, worker.kind === 'loopback' && (await bareUnder(rootPid)).includes(worker.pid))

      // 3. A native peer on the same topic: the page shows one peer.
      check(`the native peer is on the topic the page names (${JSON.stringify(joined)})`, joined?.topic?.startsWith(announced?.[2] ?? '-') === true)
      const counted = await waitShown(app, url, (page) => page.count === `1 peer (${joined?.id ?? '-'} joined)`)
      check(`the page shows one peer, the native one (${JSON.stringify(counted.page)})`, counted.found)
      const seen = await peer.next((event) => event.type === 'peer' && event.joined === true)
      check(`the native peer sees the page's worker (${JSON.stringify(seen)})`, seen?.id === announced?.[1])

      // 4. A line each way.
      const pressed = await app.evaluate(async ({ webContents }, address) => {
        const page = webContents.getAllWebContents().filter((contents) => !contents.isDestroyed() && contents.getURL() === address).sort((a, b) => b.id - a.id)[0]
        if (page === undefined) return false
        await page.executeJavaScript("document.getElementById('text').value = 'from the page'; document.querySelector('#form button[type=submit]').click()")
        return true
      }, url)
      check('the page sent a line', pressed)
      const arrived = await peer.next((event) => event.type === 'message')
      check(`the native peer receives the page's line (${JSON.stringify(arrived)})`, arrived?.text === 'from the page' && arrived.from === announced?.[1])
      peer.send({ type: 'send', text: 'from the native peer' })
      const answered = await waitShown(app, url, (page) => page.peers.includes(`${joined?.id ?? '-'}: from the native peer`))
      check(`the page shows the native peer's line (${JSON.stringify(answered.page)})`, answered.found && answered.page?.mine.includes('you: from the page') === true)
      check('the worker is still running', await bareRunning(worker.pid))

      // 5. Closing the tab ends the worker, and the native peer sees it leave. A second tab keeps the window.
      const [appTab] = await tabIds(chrome)
      await chrome.evaluate(() => { (window as unknown as { orivonShell: { runCommand: (id: string) => void } }).orivonShell.runCommand('tab.new') })
      const closedAt = Date.now()
      await chrome.click(`[data-id="${appTab as string}"] .close`)
      check(`the worker's process is gone once its tab is (pid ${worker.pid})`, await goneWithin(worker.pid, 15_000))
      console.log(`worker ${String(worker.pid)} gone ${String(Date.now() - closedAt)} ms after the tab closed`)
      const left = await peer.next((event) => event.type === 'peer' && event.joined === false)
      console.log(`the native peer saw it leave ${String(Date.now() - closedAt)} ms after the tab closed`)
      check(`the native peer sees the page's peer leave (${JSON.stringify(left)})`, left?.id === announced?.[1] && left?.peers === 0)
      check('the host says why it ended the worker', new RegExp(`a worker ended: pid ${String(worker.pid)}, `).test(mainOutput(app)))
      console.log(mainOutput(app).split('\n').filter((line) => line.includes(`pid ${String(worker.pid)}`)).join('\n'))
      console.log(JSON.stringify(peer.events))
      check('the report lists no worker', (await readBareReport(app, chrome)).workers.length === 0 && (await bareUnder(rootPid)).length === 0)
      check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
    } finally {
      await closeElectronApp(app)
      await served.close()
      peer.child.stdin?.end()
      await waitFor(() => peer.child.exitCode !== null, 10_000)
      await killChild(peer.child)
    }
  })
}, TEST_TIMEOUT_MS)
