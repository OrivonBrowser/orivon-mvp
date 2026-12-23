// A website that shows another page inside its own (`web.embed`, ADR-0039) through a tunnel: the shown page leaves by the
// tunnel its embedder leaves by, whether that comes from the website's own entry or from the tab's choice, and one already
// shown is moved when the choice changes. The shown page asks every fifth of a second, so a direct request shows at the
// server a direct connection reaches, and a tunnelled one at the server the SOCKS5 fixture maps the same name to.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/app-behaviours/e2e-tunnelled-website-embed.test.ts
import { writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { startSocks5Fixture } from '../../src/broker/route/tests/socks5-fixture.test-helpers.js'
import type { Socks5Fixture } from '../../src/broker/route/tests/socks5-fixture.test-helpers.js'
import { appManifest, grantApp } from './app-behaviour-support.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { clickAddressBarRetrying, waitForPageGlobal } from '../support/e2e-helpers.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { activeTabInfo, delay, readTabDocument, tabIds, tabViews, waitFor, waitForTab } from '../support/smoke-helpers.mjs'

const SITE = 'site.socks.test'
const GUEST = 'guest.socks.test'

const SHOWN = '<!doctype html><title>shown</title><body><script>setInterval(() => { fetch("/ping?" + Math.random()).catch(() => {}) }, 200)</script></body>'
const SCRIPT = 'window.show = (src) => { const view = document.createElement("webview"); view.src = src; view.style.width = "300px"; view.style.height = "200px"; document.body.appendChild(view); return true }'

let socks: Socks5Fixture
let sitePort = 0
let guestPort = 0
let direct = 0
let tunnelled = 0
const servers: Server[] = []

async function listen (handler: Parameters<typeof createServer>[1]): Promise<number> {
  const server = createServer(handler)
  servers.push(server)
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  return (server.address() as AddressInfo).port
}

beforeAll(async () => {
  sitePort = await listen((request, response) => {
    const script = request.url === '/app.js'
    response.writeHead(200, { 'content-type': script ? 'text/javascript' : 'text/html', 'cache-control': 'no-store' })
    response.end(script ? SCRIPT : '<!doctype html><title>embedder</title><body><script src="/app.js"></script></body>')
  })
  const shown = (count: () => void): NonNullable<Parameters<typeof createServer>[1]> => (_request, response) => {
    count()
    response.writeHead(200, { 'content-type': 'text/html', 'cache-control': 'no-store', 'access-control-allow-origin': '*' })
    response.end(SHOWN)
  }
  guestPort = await listen(shown(() => { direct += 1 }))
  const throughPort = await listen(shown(() => { tunnelled += 1 }))
  socks = await startSocks5Fixture({
    preferAuth: true,
    refuseUnmapped: true,
    names: { [`${SITE}:${String(sitePort)}`]: { host: '127.0.0.1', port: sitePort }, [`${GUEST}:${String(guestPort)}`]: { host: '127.0.0.1', port: throughPort } }
  })
}, 60_000)

afterAll(async () => {
  await socks.close()
  for (const server of servers) await new Promise<void>((resolve) => { server.close(() => { resolve() }); server.closeAllConnections() })
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const url = (): string => `http://${SITE}:${String(sitePort)}/`
const guestOrigin = (): string => `http://${GUEST}:${String(guestPort)}`

async function start (entry: boolean): Promise<{ app: ElectronApplication, chrome: Page }> {
  direct = 0
  tunnelled = 0
  const origin = new URL(url()).origin
  const launched = await launchShell({
    args: [`--host-resolver-rules=MAP ${SITE} 127.0.0.1, MAP ${GUEST} 127.0.0.1, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1`],
    seedProfile: async (userDataDir) => {
      writeFileSync(join(userDataDir, 'settings.json'), JSON.stringify({ version: 1, values: { 'network.route.proxy': `127.0.0.1:${String(socks.port)}` } }))
      if (entry) writeFileSync(join(userDataDir, 'routes.json'), JSON.stringify({ version: 1, profiles: 1, kinds: 1, origins: [origin], via: { [origin]: 'socks5' }, off: [], apart: [], apartProxy: [], apartDirect: [] }))
    }
  })
  await grantApp(launched.app, origin, appManifest('tunnelled-embed', { web: { embed: { origins: [guestOrigin()] } } }), [{ capability: 'web.embed', patterns: [guestOrigin()] }])
  return launched
}

const activeId = async (chrome: Page): Promise<string> => (await activeTabInfo(chrome)).activeId as string

async function giveProxy (app: ElectronApplication, tabId: string): Promise<void> {
  const done = await app.evaluate((_electron, id) => (globalThis as unknown as { __orivonDevTabTunnel?: { set: (tab: string, choice: string) => boolean } }).__orivonDevTabTunnel?.set(id, 'socks5'), tabId)
  expect(done, 'the test seam found the tab').toBe(true)
}

async function open (app: ElectronApplication, chrome: Page, others: readonly Page[] = []): Promise<Page> {
  await clickAddressBarRetrying(chrome, url())
  expect((await waitForTab(chrome, { address: url(), title: 'embedder' })).ok, 'the website shows').toBe(true)
  let found: Page | undefined
  expect(await waitFor(async () => {
    for (const view of tabViews(app, chrome) as Page[]) {
      try {
        if (!others.includes(view) && (await readTabDocument(view) as { href?: string } | undefined)?.href === url()) { found = view; return true }
      } catch {
        // a view that closed under the read is not the one
      }
    }
    return false
  }), 'a view shows the website').toBe(true)
  await waitForPageGlobal(found as Page, 'show')
  return found as Page
}

const show = async (view: Page): Promise<void> => { await view.evaluate((src) => { (window as unknown as { show: (s: string) => void }).show(src) }, `${guestOrigin()}/`) }

async function reached (): Promise<{ direct: number, tunnelled: boolean }> {
  await waitFor(() => direct + tunnelled > 0)
  await delay(1000)
  return { direct, tunnelled: tunnelled > 0 }
}

it('[app:tunnelled-website-embed-leaves-through-the-tunnel] a page shown by a website with a tunnel of its own goes through that tunnel, never directly', async () => {
  const { app, chrome } = await start(true)
  try {
    await show(await open(app, chrome))
    expect(await reached()).toEqual({ direct: 0, tunnelled: true })
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

it('[app:tunnelled-website-embed-leaves-through-the-tunnel] a page shown by a website in a tab set to a tunnel goes through that tunnel, never directly', async () => {
  const { app, chrome } = await start(false)
  try {
    await giveProxy(app, await activeId(chrome))
    await show(await open(app, chrome))
    expect(await reached()).toEqual({ direct: 0, tunnelled: true })
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

it('[app:tunnelled-website-embed-leaves-through-the-tunnel] a page already shown is moved to the tunnel when another tab of the website takes one', async () => {
  const { app, chrome } = await start(false)
  try {
    const plain = await open(app, chrome)
    await show(plain)
    expect(await reached(), 'with no tunnel anywhere the shown page is direct').toEqual({ direct: expect.any(Number), tunnelled: false })

    const before = (await tabIds(chrome)).length
    await chrome.click('#new-tab')
    expect(await waitFor(async () => (await tabIds(chrome)).length === before + 1)).toBe(true)
    await giveProxy(app, await activeId(chrome))
    await open(app, chrome, [plain])

    expect(await waitFor(() => tunnelled > 0), 'the shown page asks through the tunnel').toBe(true)
    await delay(1000)
    const asked = direct
    await delay(1500)
    expect(direct - asked, 'and no longer directly').toBe(0)
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)
