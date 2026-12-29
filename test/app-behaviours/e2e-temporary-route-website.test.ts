// A website opened "through my tunnel" from a routed app runs in a session made for it (./e2e-app-routed-leaving.test.ts).
// Its session is not the website's own, so no `orivon.*` call of it is answered and no page is shown inside it
// (`web.embed`): nothing the website holds a grant for leaves another way than the tunnel. A direct request shows at the
// server a direct connection reaches, a tunnelled one at the server the SOCKS5 fixture maps the same address to.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/app-behaviours/e2e-temporary-route-website.test.ts
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { createServer as createTcpServer } from 'node:net'
import type { AddressInfo, Socket } from 'node:net'
import { networkInterfaces, tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { startSocks5Fixture } from '../../src/broker/route/tests/socks5-fixture.test-helpers.js'
import type { Socks5Fixture } from '../../src/broker/route/tests/socks5-fixture.test-helpers.js'
import type { Manifest } from '../../src/contracts/index.js'
import { appManifest, grantApp } from './app-behaviour-support.js'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { clickAddressBarRetrying } from '../support/e2e-helpers.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { answerQuestion, noNativeDialogs, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { openWeb3site } from '../support/web3sites-support.js'
import { activeTabInfo, delay, tabIds, tabViews, waitFor, waitForTab } from '../support/smoke-helpers.mjs'
import { serveApp } from '../node-runtime/pinned-app.js'

const ORIGIN = 'https://temporary-route-e2e.orivon.test'
const SITE_NAME = 'site.socks.test'
const GUEST_NAME = 'guest.socks.test'
const SETTINGS_URL_PREFIX = 'orivon://settings'
const HERE = Object.values(networkInterfaces()).flatMap((list) => list ?? []).find((card) => card.family === 'IPv4' && !card.internal)?.address
const choiceOf = (name: string): string => `li.w3s-site:has-text("${name}") .app-route select`

const APP_HTML = `<!doctype html><title>temporary route</title><body>
<button id="open">open</button><script src="/app.js"></script></body>`
const APP_SCRIPT = `document.getElementById('open').addEventListener('click', () => { window.open(window.__target) })`
const SHOWN = '<!doctype html><title>shown</title><body><script>setInterval(() => { fetch("/ping?" + Math.random()).catch(() => {}) }, 200)</script></body>'
const encode = (text: string): Uint8Array => new TextEncoder().encode(text)

let dir: string
let socks: Socks5Fixture
let app: ElectronApplication
let chrome: Page
let appPage: Page
let sitePort = 0
let guestPort = 0
let tcpPort = 0
let guestDirect = 0
let guestTunnelled = 0
let tcpDirect = 0
const cleanups: Array<() => Promise<void> | void> = []

const siteUrl = (): string => `http://${SITE_NAME}:${String(sitePort)}/`
const guestOrigin = (): string => `http://${GUEST_NAME}:${String(guestPort)}`

/** The website: it shows the guest and tries a socket, and says what came of the socket in its title. */
const siteScript = (): string => `
  const view = document.createElement('webview')
  view.src = '${guestOrigin()}/'
  view.style.width = '300px'
  view.style.height = '200px'
  document.body.appendChild(view)
  const socket = async () => {
    if (window.orivon === undefined) return 'no orivon'
    try { const open = await window.orivon.net.connect({ host: '${String(HERE)}', port: ${String(tcpPort)} }); await open.close(); return 'open' } catch (error) { return String(error && (error.code || error.message)) }
  }
  socket().then((said) => { document.title = 'socket: ' + said })
`

async function listen (handler: Parameters<typeof createServer>[1]): Promise<number> {
  const server = createServer(handler)
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  cleanups.push(async () => { await new Promise<void>((resolve) => { server.close(() => { resolve() }); server.closeAllConnections() }) })
  return (server.address() as AddressInfo).port
}

const page = (body: () => { type: string, text: string }, count: () => void = () => {}): NonNullable<Parameters<typeof createServer>[1]> => (request, response) => {
  count()
  const said = request.url === '/app.js' ? { type: 'text/javascript', text: siteScript() } : body()
  response.writeHead(200, { 'content-type': said.type, 'cache-control': 'no-store', 'access-control-allow-origin': '*' })
  response.end(said.text)
}

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'orivon-temporary-route-e2e-'))
  const site = (): { type: string, text: string } => ({ type: 'text/html', text: '<!doctype html><title>website</title><body><script src="/app.js"></script></body>' })
  const shown = (): { type: string, text: string } => ({ type: 'text/html', text: SHOWN })
  sitePort = await listen(page(site))
  guestPort = await listen(page(shown, () => { guestDirect += 1 }))
  const throughGuest = await listen(page(shown, () => { guestTunnelled += 1 }))
  const open = new Set<Socket>()
  const tcp = createTcpServer((socket) => { tcpDirect += 1; open.add(socket); socket.on('error', () => {}) })
  await new Promise<void>((resolve) => { tcp.listen(0, '0.0.0.0', resolve) })
  tcpPort = (tcp.address() as AddressInfo).port
  socks = await startSocks5Fixture({
    preferAuth: true,
    refuseUnmapped: true,
    names: {
      [`${SITE_NAME}:${String(sitePort)}`]: { host: '127.0.0.1', port: sitePort },
      [`${GUEST_NAME}:${String(guestPort)}`]: { host: '127.0.0.1', port: throughGuest },
      [`${String(HERE)}:${String(tcpPort)}`]: { host: '127.0.0.1', port: throughGuest }
    }
  })
  cleanups.push(async () => { await socks.close() }, async () => { for (const socket of open) socket.destroy(); await new Promise<void>((resolve) => { tcp.close(() => { resolve() }) }) }, () => { rmSync(dir, { recursive: true, force: true }) })

  const launched = await launchShell({
    args: [`--host-resolver-rules=MAP ${SITE_NAME} 127.0.0.1, MAP ${GUEST_NAME} 127.0.0.1, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1`],
    seedProfile: async (userDataDir) => {
      writeFileSync(join(userDataDir, 'settings.json'), JSON.stringify({ version: 1, values: { 'network.route.proxy': `127.0.0.1:${String(socks.port)}` } }))
    }
  })
  app = launched.app
  chrome = launched.chrome
  await stubNativeDialogs(app)
  const manifest: Manifest = { orivonApiVersion: 0, id: 'app.orivon.behaviour.temporary-route-e2e', name: 'temporary-route-e2e', version: '1.0.0', entry: 'index.html', capabilities: { net: { tcp: { connect: ['nothing.socks.test:9'] } } } }
  expect(await serveApp(app, ORIGIN, manifest, 'tcp.connect', { '/index.html': encode(APP_HTML), '/app.js': encode(APP_SCRIPT) }, ['nothing.socks.test:9'])).toEqual({ granted: true, registered: true })
  const target = `${String(HERE)}:${String(tcpPort)}`
  await grantApp(app, new URL(siteUrl()).origin,
    appManifest('temporary-route-website', { net: { tcp: { connect: [target] } }, web: { embed: { origins: [guestOrigin()] } } }),
    [{ capability: 'tcp.connect', patterns: [target] }, { capability: 'web.embed', patterns: [guestOrigin()] }])
  await switchRoute('temporary-route-e2e', true)
  appPage = await openApp()
}, 240_000)

afterAll(async () => {
  await app.close().catch(() => {})
  for (const cleanup of cleanups) await cleanup()
  expect(await noNativeDialogs(app).catch(() => [])).toEqual([])
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** The page of the tab in front at `url`: a tab behind it may show the same address, and only the one in front is painted. */
async function frontPage (url: string): Promise<Page | undefined> {
  for (const page of tabViews(app, chrome)) {
    if (page.url() !== url || page.isClosed()) continue
    if (await page.evaluate(() => document.visibilityState).catch(() => 'hidden') === 'visible') return page
  }
  return undefined
}

async function openApp (url = `${ORIGIN}/`): Promise<Page> {
  // Typed again at the address it is on, the tab would reload and end a question asked meanwhile.
  const here = await frontPage(url)
  if (here !== undefined && (await activeTabInfo(chrome)).address === url) return here
  await clickAddressBarRetrying(chrome, url)
  expect((await waitForTab(chrome, { address: url })).ok).toBe(true)
  expect(await waitFor(async () => await frontPage(url) !== undefined)).toBe(true)
  const page = await frontPage(url) as Page
  await page.waitForLoadState('load')
  await page.waitForSelector('#open')
  return page
}

async function openSettings (): Promise<Page> {
  await chrome.evaluate(() => { (window as unknown as { orivonShell: { openInternal: (page: string, path?: string) => void } }).orivonShell.openInternal('settings', '/apps') })
  expect(await waitFor(() => app.windows().some((w) => w.url().startsWith(SETTINGS_URL_PREFIX)))).toBe(true)
  return app.windows().find((w) => w.url().startsWith(SETTINGS_URL_PREFIX)) as Page
}

async function switchRoute (name: string, on: boolean): Promise<void> {
  const settings = await openSettings()
  await openWeb3site(settings, name)
  await settings.waitForSelector(choiceOf(name))
  // The app is on the proxy (the tunnel of this spec) or on none.
  const chosen = async (): Promise<string> => await settings.locator(choiceOf(name)).inputValue()
  const wanted = on ? 'socks5' : ''
  if ((await chosen()) !== wanted) await settings.locator(choiceOf(name)).selectOption(wanted)
  expect(await waitFor(async () => (await chosen()) === wanted)).toBe(true)
  await delay(500)
}

it('[app:temporary-route-website-sends-nothing-directly] a website opened through a routed app\'s tunnel is shown no page of another origin and is answered no call, so nothing of it goes direct', async () => {
  expect(HERE, 'this computer has a LAN address for the test to reach').toBeDefined()
  await appPage.evaluate((address) => { (window as unknown as { __target: string }).__target = address }, siteUrl())
  await appPage.evaluate(() => { document.getElementById('open')?.click() })
  await waitQuestion(app)
  await answerQuestion(app, 'Through my tunnel')
  expect((await waitForTab(chrome, { address: siteUrl() })).ok).toBe(true)
  expect(await waitFor(async () => (await activeTabInfo(chrome)).title?.startsWith('socket: ') === true), 'the website says what came of its socket').toBe(true)
  await delay(2500)
  const opened = await frontPage(siteUrl())
  expect({ guestDirect, guestTunnelled, tcpDirect, socket: await opened?.title() }).toEqual({ guestDirect: 0, guestTunnelled: 0, tcpDirect: 0, socket: 'socket: denied' })

  // Opened by hand, the same website is answered and shows its page: the refusal above is the temporary session's.
  const before = (await tabIds(chrome)).length
  await chrome.click('#new-tab')
  expect(await waitFor(async () => (await tabIds(chrome)).length === before + 1)).toBe(true)
  await clickAddressBarRetrying(chrome, siteUrl())
  expect(await waitFor(async () => (await activeTabInfo(chrome)).title === 'socket: open' && guestDirect > 0)).toBe(true)
}, 3 * QA_TEST_TIMEOUT_MS)
