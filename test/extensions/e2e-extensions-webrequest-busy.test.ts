// An extension whose background page is busy answers none of the questions its blocking webRequest listeners are
// asked. A page that loads one file after another waits for it once, not for each file, and the listeners count again
// once the background page answers.
// Fixture: test/apps/extensions/webrequest-mv2/, whose background page the test keeps in a synchronous loop.
//
// Run with:
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/extensions/e2e-extensions-webrequest-busy.test.ts
import { afterAll, expect, it } from 'vitest'
import { createServer, type Server } from 'node:http'
import type { ElectronApplication } from 'playwright'
import { assertNoElectronSurvivors, launchElectron } from '../support/launch-electron.mjs'
import { evaluateRetrying, findChrome, HERMETIC_RESOLVER, waitFor, waitForTab } from '../support/smoke-helpers.mjs'
import { clickAddressBarRetrying, closeElectronApp, navigateToFixture, runPhase } from '../support/e2e-helpers.js'
import { seedFixture } from '../support/extensions-fixtures.js'

const BUSY_MS = 40_000
const DRAWN_WITHIN_MS = 20_000
const SCRIPTS = 5
const TEST_TIMEOUT_MS = 240_000

/** Asks for a URL the extension cancels until one is refused: from then on its listeners are in force. */
const ASKING_HTML = `<!doctype html>
<title>webrequest-asking</title>
<script>
(async () => {
  for (let n = 0; n < 300; n++) {
    try { await fetch('/wr-ads/ping?' + n) } catch { window.__refused = true; return }
    await new Promise((resolve) => setTimeout(resolve, 300))
  }
})()
</script>`

/** Script `n` of the chain: it loads the one after it, and the last one draws the page. */
const chainScript = (n: number): string => n === SCRIPTS
  ? 'document.body.append("drawn"); document.title = "busy-chain-drawn"'
  : `document.head.append(Object.assign(document.createElement('script'), { src: '/chain/${String(n + 1)}.js' }))`

interface Seen { readonly url: string, readonly marked: boolean }

let server: Server | undefined

afterAll(async () => {
  await new Promise<void>((resolve) => { if (server === undefined) resolve(); else server.close(() => { resolve() }) })
  expect(await assertNoElectronSurvivors()).toEqual([])
})

async function startServer (seen: Seen[]): Promise<string> {
  const started = createServer((req, res) => {
    const url = req.url ?? '/'
    // The extension adds x-wr-test to every request it has answered for.
    seen.push({ url, marked: req.headers['x-wr-test'] !== undefined })
    const script = /^\/chain\/(\d)\.js$/.exec(url)
    if (script !== null || url.startsWith('/wr-ads/')) {
      res.writeHead(200, { 'content-type': 'text/javascript' })
      res.end(script === null ? '' : chainScript(Number(script[1])))
      return
    }
    res.writeHead(200, { 'content-type': 'text/html' })
    res.end(url === '/chain' ? '<!doctype html><title>busy-chain</title><body><script src="/chain/1.js"></script></body>' : ASKING_HTML)
  })
  server = started
  await new Promise<void>((resolve) => { started.listen(0, '127.0.0.1', resolve) })
  const address = started.address()
  if (address === null || typeof address === 'string') throw new Error('fixture server did not report a port')
  return `http://127.0.0.1:${String(address.port)}`
}

/** Opens a page that asks for a URL the extension cancels; whether one was refused within `timeoutMs`. */
async function refusedWithin (app: ElectronApplication, url: string, timeoutMs: number): Promise<boolean> {
  const view = await navigateToFixture(app, url, 'webrequest-asking')
  return await waitFor(async () => await evaluateRetrying(view, () => (window as unknown as { __refused?: boolean }).__refused === true), timeoutMs)
}

it('[app:page-loads-while-an-extension-is-busy] holds a page once for an extension too busy to answer, and asks it again when it is back', async () => {
  const seen: Seen[] = []
  const origin = await startServer(seen)

  await runPhase('extensions webRequest: a busy background page', async (check) => {
    let app: ElectronApplication | undefined
    try {
      let extensionId = ''
      app = await launchElectron({
        appPath: '.',
        args: [HERMETIC_RESOLVER],
        seedProfile: async (dir) => { extensionId = seedFixture(dir, 'webrequest-mv2') },
        sandbox: true
      })
      check('the extension\'s listeners came into force (a request was refused)', await refusedWithin(app, `${origin}/before`, 20_000))

      await app.evaluate(async ({ webContents }, [id, busyMs]) => {
        const background = webContents.getAllWebContents().find((wc) => wc.getURL().startsWith(`chrome-extension://${id}/`))
        if (background === undefined) throw new Error('the extension has no background page')
        await background.executeJavaScript(`setTimeout(() => { const end = Date.now() + ${String(busyMs)}; while (Date.now() < end) {} }, 0); true`)
      }, [extensionId, BUSY_MS] as const)
      const busyFrom = Date.now()

      const chrome = findChrome(app)
      await clickAddressBarRetrying(chrome, `${origin}/chain`)
      const drawn = await waitForTab(chrome, { address: `${origin}/chain`, title: 'busy-chain-drawn' }, 2 * BUSY_MS)
      const drawnAfterMs = Date.now() - busyFrom
      check('the page was drawn', drawn.ok, JSON.stringify(drawn.info))
      check(`within ${String(DRAWN_WITHIN_MS / 1000)} s, while the background page was busy`, drawnAfterMs < DRAWN_WITHIN_MS, `${String(drawnAfterMs)} ms`)
      const ofPage = seen.filter((entry) => entry.url.startsWith('/chain'))
      check('its document and its scripts arrived one after another, each without the extension\'s header', JSON.stringify(ofPage) === JSON.stringify(
        ['/chain', ...Array.from({ length: SCRIPTS }, (_, n) => `/chain/${String(n + 1)}.js`)].map((url) => ({ url, marked: false }))
      ), JSON.stringify(ofPage))

      check('the listeners count again once the background page answers (a request was refused)', await refusedWithin(app, `${origin}/after`, 2 * BUSY_MS))
    } finally {
      if (app !== undefined) await closeElectronApp(app)
    }
  })
}, TEST_TIMEOUT_MS)
