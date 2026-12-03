// A page an app shows in a <webview> never has a name under a top-level domain that the person's own SOCKS5 proxy is found to resolve looked up by the embedded-page session,
// which is not that proxy's carrier while the app is not routed through it: a lookup anywhere else tells a resolver that cannot hold the name what the person is about to open
// (ADR-0039; docs/architecture/egress.md section Domains a proxy is found to resolve). The session sets its own request listener, so the fence every other session has from the
// web-request owner never runs there; this proves its own. The launch maps the shown names to a server on loopback with Chromium's own resolver rules, which stands in for the
// resolver answering an unknown name: a request that reaches it was resolved, and its log names the host each was for. The domain is recorded for the proxy after the launch, as
// discovery will, so no launch clause stands under the check (the test build's seam, `test/support/found-domains-support.ts`).
//
// The app holds `web.embed` for exactly two origins: an ordinary one, shown first, whose page asks for the found name as a fetch, a picture and a WebSocket, and the found one, which
// the app then asks its element to load as a document. Neither the document nor any of the three is looked up, the element's `loadURL()` rejects and the shown page stays where it
// was, and the proxy is asked for nothing.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/capabilities/e2e-embed-found-domain.test.ts
import { createServer } from 'node:http'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { startSocks5Fixture } from '../../src/broker/route/tests/socks5-fixture.test-helpers.js'
import type { Socks5Fixture } from '../../src/broker/route/tests/socks5-fixture.test-helpers.js'
import { appManifest, grantApp, pageCall, startAppServer } from '../app-behaviours/app-behaviour-support.js'
import type { AppServer } from '../app-behaviours/app-behaviour-support.js'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { foundDomainsSeamReady, recordFoundDomain } from '../support/found-domains-support.js'
import { launchShell, visit } from '../support/qa-helpers.js'
import { ABSENCE_SETTLE_MS, waitFor } from '../support/smoke-helpers.mjs'

/** A name under the domain the proxy resolves, which exists nowhere but in the launch's resolver rules, and an ordinary one beside it. */
const FOUND_HOST = 'shop.tunnelled'
const ORDINARY_HOST = 'open.embed-found.test'
const FOUND_ORIGIN = `http://${FOUND_HOST}`
const ORDINARY_ORIGIN = `http://${ORDINARY_HOST}`
const TEST_TIMEOUT_MS = 180_000

/** The ordinary page: it asks for the found name three ways and says in its title once each has ended, so the absence is read after the page has asked and not before. */
const ORDINARY_PAGE = `<!doctype html><title>asking</title><body><script>
const ended = [
  fetch('${FOUND_ORIGIN}/data').then(() => 'reached', () => 'refused'),
  new Promise((resolve) => { const picture = new Image(); picture.onload = () => resolve('reached'); picture.onerror = () => resolve('refused'); picture.src = '${FOUND_ORIGIN}/a.png' }),
  new Promise((resolve) => { try { const socket = new WebSocket('ws://${FOUND_HOST}/s'); socket.onopen = () => resolve('reached'); socket.onerror = () => resolve('refused') } catch (error) { resolve('refused') } })
]
Promise.all(ended).then((results) => { document.title = 'asked:' + results.join(',') })
</script></body>`

let appServer: AppServer
let resolved: Server
let socks: Socks5Fixture
let dir = ''
let app: ElectronApplication
let chrome: Page
let view: Page
/** The Host of each request the server stood for resolving a name saw. */
const seen: string[] = []

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'orivon-embed-found-'))
  resolved = createServer((request, response) => {
    seen.push((request.headers.host ?? '').split(':')[0] ?? '')
    if ((request.headers.host ?? '').startsWith(ORDINARY_HOST) && request.url === '/') {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(ORDINARY_PAGE)
      return
    }
    response.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><title>reached-by-resolving-the-name</title><body>resolved</body>')
  })
  await new Promise<void>((resolve) => { resolved.listen(0, '127.0.0.1', resolve) })
  const port = (resolved.address() as AddressInfo).port
  socks = await startSocks5Fixture({ preferAuth: true, refuseUnmapped: true })
  const address = `127.0.0.1:${String(socks.port)}`
  appServer = await startAppServer()
  const launched = await launchShell({
    args: [`--host-resolver-rules=MAP ${FOUND_HOST} 127.0.0.1:${String(port)}, MAP ${ORDINARY_HOST} 127.0.0.1:${String(port)}, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1`],
    seedProfile: async (userDataDir) => {
      // The proxy is set, and no site uses it: the app below is not routed.
      writeFileSync(join(userDataDir, 'settings.json'), JSON.stringify({ version: 2, values: { 'network.route.proxy': address } }))
    }
  })
  app = launched.app
  chrome = launched.chrome
  expect(await waitFor(async () => await foundDomainsSeamReady(app))).toBe(true)
  expect(await recordFoundDomain(app, '.tunnelled', { kind: 'socks5', address }), 'the domain is recorded as found for the proxy').toMatchObject({ ok: true })
  await grantApp(app, appServer.origin, appManifest('webview-found-domain', { web: { embed: { origins: [ORDINARY_ORIGIN, FOUND_ORIGIN] } } }), [{ capability: 'web.embed', patterns: [ORDINARY_ORIGIN, FOUND_ORIGIN] }])
  view = await visit(app, chrome, `${appServer.origin}/`)
}, TEST_TIMEOUT_MS)

afterAll(async () => {
  await app?.close().catch(() => {})
  await socks?.close()
  await appServer?.close()
  await new Promise<void>((resolve) => { if (resolved === undefined) resolve(); else { resolved.close(() => { resolve() }); resolved.closeAllConnections() } })
  if (dir !== '') rmSync(dir, { recursive: true, force: true })
  expect(await assertNoElectronSurvivors()).toEqual([])
})

interface Shown { readonly title: string, readonly url: string }
interface Attempt { readonly outcome: string, readonly url: string }

it('[app:found-domain-never-looked-up-for-a-shown-page] a name under a domain found for the person\'s proxy, shown by an app that is not routed through it, is never looked up: not as the shown page, nor as anything the shown page asks for', async () => {
  // ---- (1) an ordinary site the app is granted loads, which is the evidence the element works; its page asks for the found name as a fetch, a picture and a WebSocket.
  const shown = await pageCall(appServer, view, async (siteUrl: string): Promise<Shown> => {
    interface Guest extends HTMLElement { getTitle: () => string, getURL: () => string }
    const el = document.createElement('webview') as Guest
    ;(window as unknown as { __shown: Guest }).__shown = el
    el.setAttribute('src', siteUrl)
    el.style.width = '400px'
    el.style.height = '300px'
    document.body.appendChild(el)
    const deadline = Date.now() + 40_000
    let title = ''
    while (!title.startsWith('asked:') && Date.now() < deadline) {
      await new Promise((resolve) => { setTimeout(resolve, 100) })
      // Before the page is ready the element answers with an error, not a title.
      try { title = el.getTitle() } catch { title = '' }
    }
    return { title, url: el.getURL() }
  }, `${ORDINARY_ORIGIN}/`)
  expect(shown.url, 'the ordinary site was shown').toBe(`${ORDINARY_ORIGIN}/`)
  expect(shown.title, 'the page asked for the found name three ways, and every ask ended without a reply').toBe('asked:refused,refused,refused')

  // Every ask has ended, and a request the server saw is logged before its answer, so this is read once with nothing left to wait for.
  expect(seen.filter((host) => host.endsWith('.tunnelled')), 'the found name was looked up for a fetch, a picture or a WebSocket').toEqual([])

  // ---- (2) the app asks its element to load the found name as a document.
  const attempt = await pageCall(appServer, view, async (foundUrl: string): Promise<Attempt> => {
    const el = (window as unknown as { __shown: HTMLElement & { loadURL: (url: string) => Promise<void>, getURL: () => string } }).__shown
    try {
      await el.loadURL(foundUrl)
      return { outcome: 'finished', url: el.getURL() }
    } catch (error) {
      // A refused document load never commits: the element's loadURL() rejects and the shown page stays where it was.
      return { outcome: String((error as { message?: string })?.message ?? error).includes('ERR_') ? 'rejected' : 'other', url: el.getURL() }
    }
  }, `${FOUND_ORIGIN}/`)
  expect(attempt, 'the document load of the found name was refused and the shown page stayed where it was').toEqual({ outcome: 'rejected', url: `${ORDINARY_ORIGIN}/` })

  // ---- (3) nothing was looked up. A refusal is an absence: every ask above has ended, so it is read once, after a settle.
  await new Promise<void>((resolve) => { setTimeout(resolve, ABSENCE_SETTLE_MS) })
  expect(seen, 'the ordinary page was fetched, which shows the server stood for resolving a name').toContain(ORDINARY_HOST)
  expect(seen.filter((host) => host.endsWith('.tunnelled')), 'the found name was looked up and asked for').toEqual([])
  expect(socks.requests, 'the proxy was asked for a name by a session that is not on it').toEqual([])
}, TEST_TIMEOUT_MS)
