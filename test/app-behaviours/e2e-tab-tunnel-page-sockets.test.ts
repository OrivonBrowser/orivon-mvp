// A website in a tab set to a tunnel reaches nothing but through it: not only its requests, but every `orivon.net` call it
// makes under its grants. The website has no tunnel of its own. Its sockets go to this computer's LAN address, which a
// direct socket reaches (a counting server listens there) and which the SOCKS5 fixture maps elsewhere, so each socket is
// seen either at the proxy or directly. A name only the proxy knows, a datagram, a network bind, a network listener and a
// name lookup are tried too. The second case holds a socket opened before any tab had a tunnel, and the third gives the other
// tab a tunnel that is no longer installed. The last opens the website from a routed app, "through my tunnel", which
// shows it in a temporary session that no tab choice and no entry of the website's records.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/app-behaviours/e2e-tab-tunnel-page-sockets.test.ts
import { createSocket } from 'node:dgram'
import { writeFileSync } from 'node:fs'
import { createServer as createHttpServer } from 'node:http'
import { createServer as createTcpServer } from 'node:net'
import type { AddressInfo, Socket } from 'node:net'
import { networkInterfaces } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { startSocks5Fixture } from '../../src/broker/route/tests/socks5-fixture.test-helpers.js'
import type { Socks5Fixture } from '../../src/broker/route/tests/socks5-fixture.test-helpers.js'
import { appManifest, grantApp } from './app-behaviour-support.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { clickAddressBarRetrying, waitForPageGlobal } from '../support/e2e-helpers.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { answerQuestion, waitQuestion } from '../support/question-support.js'
import { openWeb3site } from '../support/web3sites-support.js'
import { serveApp } from '../node-runtime/pinned-app.js'
import { activeTabInfo, delay, readTabDocument, tabIds, tabViews, waitFor, waitForTab } from '../support/smoke-helpers.mjs'

const SITE = 'site.socks.test'
const NAMED = 'named.socks.test'
const APP = 'https://tab-tunnel-opener-e2e.orivon.test'
const HERE = Object.values(networkInterfaces()).flatMap((list) => list ?? []).find((card) => card.family === 'IPv4' && !card.internal)?.address

/** A TCP echo on every interface that counts what reaches it. */
async function counting (): Promise<{ port: number, connections: () => number, closed: () => number, close: () => Promise<void> }> {
  const open = new Set<Socket>()
  let connections = 0
  let closed = 0
  const server = createTcpServer((socket) => {
    connections += 1
    open.add(socket)
    socket.on('error', () => {})
    socket.on('close', () => { open.delete(socket); closed += 1 })
    socket.on('data', (chunk) => socket.write(chunk))
  })
  await new Promise<void>((resolve) => { server.listen(0, '0.0.0.0', resolve) })
  return {
    port: (server.address() as AddressInfo).port,
    connections: () => connections,
    closed: () => closed,
    close: async () => {
      for (const socket of open) socket.destroy()
      await new Promise<void>((resolve) => { server.close(() => { resolve() }) })
    }
  }
}

async function datagrams (): Promise<{ port: number, hits: () => number, close: () => void }> {
  const socket = createSocket('udp4')
  let hits = 0
  socket.on('message', () => { hits += 1 })
  await new Promise<void>((resolve) => { socket.bind(0, '0.0.0.0', resolve) })
  return { port: socket.address().port, hits: () => hits, close: () => { socket.close() } }
}

/** The website's own script: the calls run in the page, so `window.orivon` answers them as the website's. */
const SCRIPT = `
const net = () => window.orivon.net
const code = (error) => String(error && (error.code || error.message) || error)
const attempt = async (work) => { try { return await work() } catch (error) { return code(error) } }
let held
window.probe = {
  tcp: (host, port) => attempt(async () => { const socket = await net().connect({ host, port }); await socket.close(); return 'open' }),
  secure: (host, port) => attempt(async () => { const socket = await net().connectSecure({ host, port }); await socket.close(); return 'open' }),
  hold: (host, port) => attempt(async () => { held = await net().connect({ host, port }); return 'open' }),
  bind: (scope) => attempt(async () => { const socket = await net().udpBind({ port: 0, scope }); await socket.close(); return 'bound' }),
  datagram: (host, port) => attempt(async () => {
    const socket = await net().udpBind({ port: 0, scope: 'network' }).catch(async () => await net().udpBind({ port: 0, scope: 'local' }))
    const writer = socket.writable.getWriter()
    await writer.write({ data: new Uint8Array([1]), address: host, port, family: 'IPv4' })
    await new Promise((resolve) => setTimeout(resolve, 500))
    await socket.close()
    return 'written'
  }),
  listen: () => attempt(async () => { const server = await net().listen({ port: 0, scope: 'network' }); await server.close(); return 'listening' }),
  lookup: (hostname) => attempt(async () => { await net().lookup({ hostname }); return 'resolved' })
}
`

let socks: Socks5Fixture
let tcp: Awaited<ReturnType<typeof counting>>
let tls: Awaited<ReturnType<typeof counting>>
let held: Awaited<ReturnType<typeof counting>>
let udp: Awaited<ReturnType<typeof datagrams>>
let through: Awaited<ReturnType<typeof counting>>
let sitePort = 0
let throughUdp: Awaited<ReturnType<typeof datagrams>>
const cleanups: Array<() => Promise<void> | void> = []

beforeAll(async () => {
  const site = createHttpServer((request, response) => {
    const script = request.url === '/app.js'
    response.writeHead(200, { 'content-type': script ? 'text/javascript' : 'text/html', 'cache-control': 'no-store' })
    response.end(script ? SCRIPT : '<!doctype html><title>sockets</title><body><script src="/app.js"></script></body>')
  })
  await new Promise<void>((resolve) => { site.listen(0, '127.0.0.1', resolve) })
  sitePort = (site.address() as AddressInfo).port
  ;[tcp, tls, held, through] = [await counting(), await counting(), await counting(), await counting()]
  udp = await datagrams()
  throughUdp = await datagrams()
  const to = (port: number): { host: string, port: number } => ({ host: '127.0.0.1', port })
  socks = await startSocks5Fixture({
    preferAuth: true,
    refuseUnmapped: true,
    names: {
      [`${SITE}:${String(sitePort)}`]: to(sitePort),
      [`${String(HERE)}:${String(tcp.port)}`]: to(through.port),
      [`${String(HERE)}:${String(tls.port)}`]: to(through.port),
      [`${String(HERE)}:${String(held.port)}`]: to(through.port),
      [`${NAMED}:${String(tcp.port)}`]: to(through.port),
      [`${String(HERE)}:${String(udp.port)}`]: to(throughUdp.port)
    }
  })
  cleanups.push(
    async () => { await new Promise<void>((resolve) => { site.close(() => { resolve() }); site.closeAllConnections() }) },
    ...[tcp, tls, held, through].map((server) => async () => { await server.close() }),
    udp.close, throughUdp.close,
    async () => { await socks.close() }
  )
}, 60_000)

afterAll(async () => {
  for (const cleanup of cleanups) await cleanup()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const url = (): string => `http://${SITE}:${String(sitePort)}/`

async function start (): Promise<{ app: ElectronApplication, chrome: Page }> {
  const launched = await launchShell({
    args: [`--host-resolver-rules=MAP ${SITE} 127.0.0.1, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1`],
    seedProfile: async (userDataDir) => {
      writeFileSync(join(userDataDir, 'settings.json'), JSON.stringify({ version: 1, values: { 'network.route.proxy': `127.0.0.1:${String(socks.port)}` } }))
    }
  })
  const lan = [tcp.port, tls.port, held.port].map((port) => `${String(HERE)}:${String(port)}`)
  const connect = [...lan, `${NAMED}:${String(tcp.port)}`]
  const send = [`${String(HERE)}:${String(udp.port)}`]
  const ports = ['1024-65535']
  await grantApp(launched.app, new URL(url()).origin,
    appManifest('tab-tunnel-sockets', { net: { tcp: { connect, listen: { network: ports } }, udp: { bind: { local: ports, network: ports }, send }, https: { connect: lan } } }),
    [
      { capability: 'tcp.connect', patterns: connect }, { capability: 'https.connect', patterns: lan }, { capability: 'udp.send', patterns: send },
      { capability: 'udp.bind.local', patterns: ports }, { capability: 'udp.bind.network', patterns: ports }, { capability: 'tcp.listen.network', patterns: ports }
    ])
  return launched
}

const activeId = async (chrome: Page): Promise<string> => (await activeTabInfo(chrome)).activeId as string

async function giveTunnel (app: ElectronApplication, tabId: string, choice = 'socks5'): Promise<void> {
  const done = await app.evaluate((_electron, given) => (globalThis as unknown as { __orivonDevTabTunnel?: { set: (tab: string, choice: string) => boolean } }).__orivonDevTabTunnel?.set(given.tabId, given.choice), { tabId, choice })
  expect(done, 'the test seam found the tab').toBe(true)
}

/** Types the website's address in the tab in front and returns its view once its script has run: a view not in `others`. */
async function open (app: ElectronApplication, chrome: Page, others: readonly Page[] = []): Promise<Page> {
  await clickAddressBarRetrying(chrome, url())
  expect((await waitForTab(chrome, { address: url(), title: 'sockets' })).ok, 'the website shows').toBe(true)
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
  await waitForPageGlobal(found as Page, 'probe')
  return found as Page
}

async function probe (view: Page, name: string, ...args: ReadonlyArray<string | number>): Promise<string> {
  return await view.evaluate(async ({ method, values }) => await (window as unknown as { probe: Record<string, (...a: unknown[]) => Promise<string>> }).probe[method]?.(...values) as string, { method: name, values: [...args] })
}

const connected = (host: string, port: number): number => socks.requests.filter((request) => request.command === 'connect' && request.destination === host && request.port === port).length

it('[app:tab-tunnel-carries-the-page-sockets] a website in a tab set to a tunnel reaches a peer only through it: TCP, TLS, a name and a datagram go to the proxy, and a network bind, a network listener and a lookup are refused', async () => {
  expect(HERE, 'this computer has a LAN address for the test to reach').toBeDefined()
  const here = String(HERE)
  const { app, chrome } = await start()
  try {
    await giveTunnel(app, await activeId(chrome))
    const view = await open(app, chrome)
    await probe(view, 'tcp', here, tcp.port)
    await probe(view, 'secure', here, tls.port)
    await probe(view, 'tcp', NAMED, tcp.port)
    await probe(view, 'datagram', here, udp.port)
    const refused = { bind: await probe(view, 'bind', 'network'), listen: await probe(view, 'listen'), lookup: await probe(view, 'lookup', NAMED) }
    await delay(1000)
    expect({
      direct: { tcp: tcp.connections(), tls: tls.connections(), datagrams: udp.hits() },
      proxy: { tcp: connected(here, tcp.port), tls: connected(here, tls.port), named: connected(NAMED, tcp.port), datagrams: socks.datagrams.filter((key) => key === `${here}:${String(udp.port)}`).length },
      refused
    }).toEqual({
      direct: { tcp: 0, tls: 0, datagrams: 0 },
      proxy: { tcp: 1, tls: 1, named: 1, datagrams: 1 },
      refused: { bind: 'denied', listen: 'denied', lookup: 'denied' }
    })
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

it('[app:tab-tunnel-carries-the-page-sockets] a socket opened before another tab of the same website took a tunnel is closed, and the tab with no choice goes through the tunnel from then on', async () => {
  const here = String(HERE)
  const { app, chrome } = await start()
  try {
    const plain = await open(app, chrome)
    expect(await probe(plain, 'hold', here, held.port)).toBe('open')
    expect(await waitFor(() => held.connections() === 1), 'with no tunnel anywhere the socket is direct').toBe(true)

    const before = (await tabIds(chrome)).length
    await chrome.click('#new-tab')
    expect(await waitFor(async () => (await tabIds(chrome)).length === before + 1)).toBe(true)
    await giveTunnel(app, await activeId(chrome))
    const tunnelled = await open(app, chrome, [plain])

    expect(await waitFor(() => held.closed() === 1), 'the direct socket is closed').toBe(true)
    const direct = tcp.connections()
    const asked = connected(here, tcp.port)
    await probe(plain, 'tcp', here, tcp.port)
    await probe(tunnelled, 'tcp', here, tcp.port)
    await delay(1000)
    expect({ direct: tcp.connections() - direct, proxy: connected(here, tcp.port) - asked }).toEqual({ direct: 0, proxy: 2 })
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

it('[app:tab-tunnel-carries-the-page-sockets] while a tab on a tunnel that is gone is at the website, no socket of the website opens in any tab, and one open before is closed', async () => {
  const here = String(HERE)
  const { app, chrome } = await start()
  try {
    const plain = await open(app, chrome)
    const before = held.closed()
    expect(await probe(plain, 'hold', here, held.port)).toBe('open')

    const tabs = (await tabIds(chrome)).length
    await chrome.click('#new-tab')
    expect(await waitFor(async () => (await tabIds(chrome)).length === tabs + 1)).toBe(true)
    await giveTunnel(app, await activeId(chrome), 't-0123456789abcdef')
    await clickAddressBarRetrying(chrome, url())

    expect(await waitFor(() => held.closed() === before + 1), 'the direct socket is closed').toBe(true)
    const direct = tcp.connections()
    const asked = connected(here, tcp.port)
    const refused = [await probe(plain, 'tcp', here, tcp.port), await probe(plain, 'secure', here, tls.port), await probe(plain, 'listen')]
    await delay(500)
    expect({ refused, direct: tcp.connections() - direct, proxy: connected(here, tcp.port) - asked }).toEqual({ refused: ['unreachable', 'unreachable', 'denied'], direct: 0, proxy: 0 })
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

/** An installed app on the proxy, whose page opens the website: the person is asked, and answers "Through my tunnel". */
async function openThroughTunnel (app: ElectronApplication, chrome: Page): Promise<Page> {
  const encode = (text: string): Uint8Array => new TextEncoder().encode(text)
  const manifest = appManifest('tab-tunnel-opener', { net: { tcp: { connect: ['nothing.socks.test:9'] } } })
  expect(await serveApp(app, APP, manifest, 'tcp.connect', {
    '/index.html': encode('<!doctype html><title>opener</title><body><script src="/app.js"></script></body>'),
    '/app.js': encode('window.go = (address) => { location.href = address }')
  }, ['nothing.socks.test:9'])).toEqual({ granted: true, registered: true })

  await chrome.evaluate(() => { (window as unknown as { orivonShell: { openInternal: (page: string, path?: string) => void } }).orivonShell.openInternal('settings', '/apps') })
  expect(await waitFor(() => app.windows().some((w) => w.url().startsWith('orivon://settings')))).toBe(true)
  const settings = app.windows().find((w) => w.url().startsWith('orivon://settings')) as Page
  await openWeb3site(settings, 'tab-tunnel-opener')
  const choice = 'li.w3s-site:has-text("tab-tunnel-opener") .app-route select'
  await settings.waitForSelector(choice)
  await settings.locator(choice).selectOption('socks5')
  expect(await waitFor(async () => await settings.locator(choice).inputValue() === 'socks5')).toBe(true)
  await delay(500)

  await clickAddressBarRetrying(chrome, `${APP}/`)
  let opener: Page | undefined
  expect(await waitFor(() => { opener = (tabViews(app, chrome) as Page[]).find((view) => !view.isClosed() && view.url() === `${APP}/`); return opener !== undefined })).toBe(true)
  await waitForPageGlobal(opener as Page, 'go')
  await (opener as Page).evaluate((address) => { (window as unknown as { go: (to: string) => void }).go(address) }, url())
  await waitQuestion(app)
  await answerQuestion(app, 'Through my tunnel')
  let found: Page | undefined
  expect(await waitFor(async () => {
    for (const view of tabViews(app, chrome) as Page[]) {
      try {
        if ((await readTabDocument(view) as { href?: string } | undefined)?.href === url()) { found = view; return true }
      } catch {
        // a view that closed under the read is not the one
      }
    }
    return false
  }), 'a view shows the website').toBe(true)
  await waitForPageGlobal(found as Page, 'probe')
  return found as Page
}

it('[app:tab-tunnel-carries-the-page-sockets] a website a routed app opened through the tunnel, in a temporary session, reaches a peer only through it', async () => {
  const here = String(HERE)
  const { app, chrome } = await start()
  try {
    const direct = { tcp: tcp.connections(), datagrams: udp.hits() }
    const asked = { tcp: connected(here, tcp.port), datagrams: socks.datagrams.filter((key) => key === `${here}:${String(udp.port)}`).length }
    const view = await openThroughTunnel(app, chrome)
    await probe(view, 'tcp', here, tcp.port)
    await probe(view, 'datagram', here, udp.port)
    const refused = [await probe(view, 'listen'), await probe(view, 'lookup', NAMED)]
    await delay(1000)
    expect({
      direct: { tcp: tcp.connections() - direct.tcp, datagrams: udp.hits() - direct.datagrams },
      proxy: { tcp: connected(here, tcp.port) - asked.tcp, datagrams: socks.datagrams.filter((key) => key === `${here}:${String(udp.port)}`).length - asked.datagrams },
      refused
    }).toEqual({ direct: { tcp: 0, datagrams: 0 }, proxy: { tcp: 1, datagrams: 1 }, refused: ['denied', 'denied'] })
  } finally {
    await closeElectron(app)
  }
}, 3 * QA_TEST_TIMEOUT_MS)
