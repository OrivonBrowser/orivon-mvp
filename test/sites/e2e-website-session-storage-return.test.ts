// A website keeps what it wrote to sessionStorage when its tab visits an app and comes back. In a browser a tab holds one
// session-storage namespace for as long as it lives, so a sign-in that keeps its challenge there, sends the person
// through an app's page and takes the tab back finds the challenge where it left it. The app's own side of this is
// e2e-session-storage-return.test.ts: there the app is the page that comes back, here it is the page the tab passes through.
//
// sessionStorage lives in a view, which no unit test's fake has, so only a real launch shows whether the tab returns to
// the view that holds it (src/main/shell/tab-parking.ts). The tab's Back and Forward still walk website, app, website in
// order, each page shown from a view that holds it.
//
// RUN THIS WITH:
//   node scripts/build-e2e.mjs && node scripts/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/sites/e2e-website-session-storage-return.test.ts
import { afterAll, expect, it } from 'vitest'
import { createServer, type Server } from 'node:http'
import { assertNoElectronSurvivors, launchElectron, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { findChrome, HERMETIC_RESOLVER, mismatch, waitFor, waitForTab } from '../support/smoke-helpers.mjs'
import {
  ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, runPhase,
  waitForAddressBarStable
} from '../support/e2e-helpers.js'
import type { DevGrantRequest } from '../../src/main/dev/dev-grant.js'
import type { Grant, Manifest } from '../../src/contracts/index.js'

const FIXTURE_MANIFEST: Manifest = {
  orivonApiVersion: 0,
  id: 'app.orivon.website-session-storage-fixture',
  name: 'Website session-storage fixture',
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

const WAIT_BUDGET_MS = 8_000 + ADDRESS_BAR_STABLE_TIMEOUT_MS + DEFAULT_ACTION_TIMEOUT_MS * 8 + 24_000 + 8_000 + APP_CLOSE_RACE_MS
const TEST_TIMEOUT_MS = WAIT_BUDGET_MS + 30_000

it('[app:website-sessionstorage-survives-app-visit] a website finds its sessionStorage where it left it when the tab passes through an app and comes back', async () => {
  let appOrigin = ''
  let websiteOrigin = ''
  websiteServer = createServer((req, res) => {
    // Each page reads what is there before it writes, so its title says what the page found.
    if (req.url === '/start.js') {
      res.writeHead(200, { 'content-type': 'text/javascript' })
      res.end(`
        document.title = 'start:' + (sessionStorage.getItem('challenge') ?? 'missing')
        sessionStorage.setItem('challenge', 'challenge-1')
        document.getElementById('go').onclick = () => { location.href = '${appOrigin}/consent' }
      `)
      return
    }
    if (req.url === '/return.js') {
      res.writeHead(200, { 'content-type': 'text/javascript' })
      res.end("document.title = 'return:' + (sessionStorage.getItem('challenge') ?? 'missing')")
      return
    }
    res.writeHead(200, { 'content-type': 'text/html' })
    if (req.url === '/start') res.end(pageWith('start', '<button id="go">Continue</button>', 'start.js'))
    else res.end(pageWith('return', '', 'return.js'))
  })
  websiteOrigin = await listen(websiteServer)
  appServer = createServer((req, res) => {
    if (req.url === '/consent.js') {
      res.writeHead(200, { 'content-type': 'text/javascript' })
      res.end(`document.getElementById('back').onclick = () => { location.href = '${websiteOrigin}/return' }`)
      return
    }
    res.writeHead(200, { 'content-type': 'text/html' })
    res.end(pageWith('app', '<button id="back">Done</button>', 'consent.js'))
  })
  appOrigin = await listen(appServer)
  const startUrl = `${websiteOrigin}/start`
  const consentUrl = `${appOrigin}/consent`
  const returnUrl = `${websiteOrigin}/return`

  await runPhase('a website reads its sessionStorage after the tab visited an app', async (check) => {
    let app: Awaited<ReturnType<typeof launchElectron>> | undefined
    try {
      app = await launchElectron({ appPath: '.', args: [HERMETIC_RESOLVER] })
      const ready = await waitFor(() => (app as NonNullable<typeof app>).windows().length === 2)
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
      await clickAddressBarRetrying(chrome, startUrl)
      const started = await waitForTab(chrome, { address: startUrl, title: 'start:missing' })
      check("the website's first visit finds nothing in sessionStorage", started.ok, mismatch({ title: 'start:missing' }, started.info))

      // Real clicks: Chromium's Back skips a page that navigated away without the person's activation.
      const startPage = app.windows().find((w) => w.url() === startUrl)
      check('the start page is reachable to click', startPage !== undefined)
      await startPage?.click('#go')
      const inApp = await waitForTab(chrome, { address: consentUrl, title: 'app' })
      check("the tab is on the app's page", inApp.ok, mismatch({ address: consentUrl, title: 'app' }, inApp.info))
      const appPage = app.windows().find((w) => w.url() === consentUrl)
      check("the app's page is reachable to click", appPage !== undefined)
      await appPage?.click('#back')

      const expected = { address: returnUrl, title: 'return:challenge-1' }
      const back = await waitForTab(chrome, expected)
      check("the website's page reads what its first page left in sessionStorage", back.ok, mismatch(expected, back.info))
      if (!back.ok) return

      // The tab's own Back and Forward walk the three pages in order, and the first page still has what it wrote.
      await chrome.click('#back')
      const backToApp = await waitForTab(chrome, { address: consentUrl, title: 'app', forwardDisabled: false })
      check('Back from the return reaches the app page', backToApp.ok, mismatch({ address: consentUrl, title: 'app' }, backToApp.info))
      await chrome.click('#back')
      const backToStart = await waitForTab(chrome, { address: startUrl, title: 'start:challenge-1', backDisabled: true })
      check('Back from the app page reaches the first page, which finds its sessionStorage and is the start of the list', backToStart.ok, mismatch({ address: startUrl, title: 'start:challenge-1', backDisabled: true }, backToStart.info))
      await chrome.click('#forward')
      const forwardToApp = await waitForTab(chrome, { address: consentUrl, title: 'app' })
      check('Forward reaches the app page again', forwardToApp.ok, mismatch({ address: consentUrl, title: 'app' }, forwardToApp.info))
      await chrome.click('#forward')
      const forwardToReturn = await waitForTab(chrome, { address: returnUrl, title: 'return:challenge-1', forwardDisabled: true })
      check('Forward reaches the return page, the end of the list', forwardToReturn.ok, mismatch({ address: returnUrl, title: 'return:challenge-1', forwardDisabled: true }, forwardToReturn.info))
    } finally {
      if (app !== undefined) await closeElectronApp(app)
    }
  })
}, TEST_TIMEOUT_MS)
