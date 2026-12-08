// A page the tab reaches from an app's page reads the referrer Chromium would have sent. The move from an app's view to a
// website's is made after the page has committed (src/main/shell/tab-view.ts, `did-navigate`), and the page is loaded again in
// the view that suits it: that second load must send the referrer the first one sent, never more and never less. A page
// that asked for no referrer, or for the whole address, is read the way it asked.
//
// Only a real launch shows what `document.referrer` reads, because it is the engine that decides it.
//
// RUN THIS WITH:
//   node scripts/build-e2e.mjs && node scripts/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/sites/e2e-swapped-load-referrer.test.ts
import { afterAll, expect, it } from 'vitest'
import { createServer, type Server } from 'node:http'
import { assertNoElectronSurvivors, launchElectron, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { findChrome, HERMETIC_RESOLVER, mismatch, waitFor, waitForTab } from '../support/smoke-helpers.mjs'
import {
  ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, runPhase,
  shellWindowCount, waitForAddressBarStable
} from '../support/e2e-helpers.js'
import type { DevGrantRequest } from '../../src/main/dev/dev-grant.js'
import type { Grant, Manifest } from '../../src/contracts/index.js'

const FIXTURE_MANIFEST: Manifest = {
  orivonApiVersion: 0,
  id: 'app.orivon.swapped-load-referrer-fixture',
  name: 'Swapped load referrer fixture',
  version: '0.1.0',
  entry: 'index.html',
  capabilities: {}
}

let appServer: Server | undefined
let websiteServer: Server | undefined

async function listen (server: Server): Promise<string> {
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('fixture server did not report a port')
  return `http://127.0.0.1:${String(address.port)}`
}

// External scripts, never inline: the granted app origin sends no CSP header of its own, so Orivon's own appended one
// (no 'unsafe-inline' in script-src) is the only policy in force there.
function pageWith (title: string, body: string, scriptSrc: string): string {
  return `<!doctype html><title>${title}</title>${body}<script src="${scriptSrc}"></script>`
}

afterAll(async () => {
  await Promise.all([appServer, websiteServer].map(async (s) => {
    if (s !== undefined) await new Promise<void>((resolve) => { s.close(() => { resolve() }) })
  }))
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const WAIT_BUDGET_MS = 8_000 + ADDRESS_BAR_STABLE_TIMEOUT_MS + DEFAULT_ACTION_TIMEOUT_MS * 20 + 40_000 + APP_CLOSE_RACE_MS
const TEST_TIMEOUT_MS = WAIT_BUDGET_MS + 30_000

it('[app:swapped-load-keeps-its-referrer] a page reached from an app reads the referrer its navigation carried: the default policy, none, and the whole address', async () => {
  let appOrigin = ''
  let websiteOrigin = ''
  websiteServer = createServer((req, res) => {
    if (req.url === '/return.js') {
      res.writeHead(200, { 'content-type': 'text/javascript' })
      res.end("document.title = 'ref:' + document.referrer")
      return
    }
    res.writeHead(200, { 'content-type': 'text/html' })
    res.end(pageWith('return', '', 'return.js'))
  })
  websiteOrigin = await listen(websiteServer)
  appServer = createServer((req, res) => {
    if (req.url === '/consent.js') {
      res.writeHead(200, { 'content-type': 'text/javascript' })
      res.end(`document.getElementById('script').onclick = () => { location.href = '${websiteOrigin}/return?by=script' }`)
      return
    }
    res.writeHead(200, { 'content-type': 'text/html' })
    res.end(pageWith('app', [
      '<button id="script">Script</button>',
      `<a id="plain" href="${websiteOrigin}/return?by=plain">Plain link</a>`,
      `<a id="none" href="${websiteOrigin}/return?by=none" referrerpolicy="no-referrer">No referrer</a>`,
      `<a id="same" href="${websiteOrigin}/return?by=same" referrerpolicy="same-origin">Same origin only</a>`,
      `<a id="full" href="${websiteOrigin}/return?by=full" referrerpolicy="unsafe-url">Whole address</a>`
    ].join(''), 'consent.js'))
  })
  appOrigin = await listen(appServer)
  const consentUrl = `${appOrigin}/consent`

  await runPhase('a page reached from an app reads the referrer its navigation carried', async (check) => {
    let app: Awaited<ReturnType<typeof launchElectron>> | undefined
    try {
      app = await launchElectron({ appPath: '.', args: [HERMETIC_RESOLVER] })
      const ready = await waitFor(async () => await shellWindowCount(app as NonNullable<typeof app>) === 2)
      check('the shell reaches its launch-time window count', ready)

      // Only the app is granted: the website stays an ordinary page of the shared default session.
      const granted = await app.evaluate(async (_electron, request: DevGrantRequest) => {
        const hook = (globalThis as unknown as { __orivonDevGrant?: (r: DevGrantRequest) => Promise<Grant> }).__orivonDevGrant
        if (typeof hook !== 'function') return false
        await hook(request)
        return true
      }, { origin: appOrigin, manifest: FIXTURE_MANIFEST, capability: 'id', patterns: [] } satisfies DevGrantRequest)
      check('the developer-only grant hook is installed in this build (npm run test:e2e builds with ORIVON_ENABLE_DEV_GRANT=1)', granted)
      if (!granted) throw new Error('dev-grant hook missing -- was this built via npm run test:e2e?')

      const chrome = findChrome(app)
      await waitForAddressBarStable(chrome)

      // What Chromium sends under each policy, from a page of `appOrigin` at `/consent`: the origin across origins by default,
      // nothing for `no-referrer` and `same-origin`, the whole address for `unsafe-url`.
      const cases: Array<{ id: string, by: string, referrer: string, why: string }> = [
        { id: '#script', by: 'script', referrer: `${appOrigin}/`, why: "a script's navigation sends the browser's default policy, the app's origin" },
        { id: '#plain', by: 'plain', referrer: `${appOrigin}/`, why: "a link's navigation sends the app's origin" },
        { id: '#none', by: 'none', referrer: '', why: 'a link that asks for no referrer sends none' },
        { id: '#same', by: 'same', referrer: '', why: 'a link that asks for the referrer on its own origin only sends none across origins' },
        { id: '#full', by: 'full', referrer: consentUrl, why: 'a link that asks for the whole address sends it' }
      ]
      for (const one of cases) {
        // Real clicks, from the app's page, which the tab reaches by its address.
        await clickAddressBarRetrying(chrome, consentUrl)
        const inApp = await waitForTab(chrome, { address: consentUrl, title: 'app' })
        check(`the tab is on the app's page (${one.id})`, inApp.ok, mismatch({ address: consentUrl, title: 'app' }, inApp.info))
        if (!inApp.ok) return
        const appPage = app.windows().find((w) => w.url() === consentUrl)
        check(`the app's page is reachable to click (${one.id})`, appPage !== undefined)
        await appPage?.click(one.id)
        const expected = { address: `${websiteOrigin}/return?by=${one.by}`, title: `ref:${one.referrer}` }
        const reached = await waitForTab(chrome, expected)
        check(`${one.why} (${one.id})`, reached.ok, mismatch(expected, reached.info))
      }
    } finally {
      if (app !== undefined) await closeElectronApp(app)
    }
  })
}, TEST_TIMEOUT_MS)
