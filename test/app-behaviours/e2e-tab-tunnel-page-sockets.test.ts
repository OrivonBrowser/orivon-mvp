// A website in a tab set to a tunnel reaches nothing but through it: not only its requests, but every `orivon.net` call it
// makes under its grants. The website has no tunnel of its own. Its sockets go to this computer's LAN address, which a
// direct socket reaches (a counting server listens there) and which the SOCKS5 fixture maps elsewhere, so each socket is
// seen either at the proxy or directly. A name only the proxy knows, a datagram, a network bind, a network listener and a
// name lookup are tried too; then the same while the tab loads another address, moves to one and closes, with the page
// dialling all the time; then beside a tab of the same website that has no tunnel, which stays as it is, also when the
// tunnel's tab is on one that is no longer installed. The last opens the website from a routed app, "through my tunnel":
// the temporary session that shows it is not the website's own, so its calls are refused and nothing leaves.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/app-behaviours/e2e-tab-tunnel-page-sockets.test.ts
import { writeFileSync } from 'node:fs'
import { networkInterfaces } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { startDnsServer } from '../../src/broker/dns/tests/dns-server.test-helpers.js'
import type { DnsFixture } from '../../src/broker/dns/tests/dns-server.test-helpers.js'
import { reachableCards } from '../../src/broker/policy/local-addresses.js'
import { startSocks5Fixture } from '../../src/broker/route/tests/socks5-fixture.test-helpers.js'
import type { Socks5Fixture } from '../../src/broker/route/tests/socks5-fixture.test-helpers.js'
import { appManifest, grantApp } from './app-behaviour-support.js'
import { activeId, counting, countingDatagrams, giveProxy, HERE, newTab, openSite, viewShowing, website } from './tab-tunnel-support.js'
import type { Counting, CountingDatagrams, Website } from './tab-tunnel-support.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { clickAddressBarRetrying, waitForPageGlobal } from '../support/e2e-helpers.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { answerQuestion, waitQuestion } from '../support/question-support.js'
import { openWeb3site } from '../support/web3sites-support.js'
import { serveApp } from '../node-runtime/pinned-app.js'
import { delay, tabIds, tabViews, waitFor, waitForTab } from '../support/smoke-helpers.mjs'

/** An address `net.localAddresses` tells; none on a machine whose one card holds an address no network uses (a documentation range, say). */
const CARD = reachableCards(networkInterfaces()).flatMap((one) => one.addresses).find((one) => one.family === 'IPv4')?.address

const SITE = 'site.socks.test'
/** A website that takes a connection and never answers. */
const SLOW = 'slow.socks.test'
const NEXT = 'next.socks.test'
const NAMED = 'named.socks.test'
/** A name a DNS server on this computer has records of. */
const RECORDS = 'records-fixture.net'
/** An installed app whose page opens the website. */
const APP = 'https://tab-tunnel-opener-e2e.orivon.test'

/** The website's own script: the calls run in the page, so `window.orivon` answers them as the website's. */
const SCRIPT = `
const net = () => window.orivon.net
const code = (error) => String(error && (error.code || error.message) || error)
const attempt = async (work) => { try { return await work() } catch (error) { return code(error) } }
let held, bound
const send = async (socket, host, port) => { const writer = socket.writable.getWriter(); await writer.write({ data: new Uint8Array([1]), address: host, port, family: 'IPv4' }); writer.releaseLock() }
window.probe = {
  tcp: (host, port) => attempt(async () => { const socket = await net().connect({ host, port }); await socket.close(); return 'open' }),
  secure: (host, port) => attempt(async () => { const socket = await net().connectSecure({ host, port }); await socket.close(); return 'open' }),
  hold: (host, port) => attempt(async () => { held = await net().connect({ host, port }); return 'open' }),
  bind: (scope, family) => attempt(async () => { const socket = await net().udpBind({ port: 0, scope, ...(family === undefined ? {} : { family }) }); await socket.close(); return 'bound' }),
  datagram: (host, port) => attempt(async () => {
    const socket = await net().udpBind({ port: 0, scope: 'network' }).catch(async () => await net().udpBind({ port: 0, scope: 'local' }))
    await send(socket, host, port)
    await new Promise((resolve) => setTimeout(resolve, 500))
    await socket.close()
    return 'written'
  }),
  bindAndKeep: () => attempt(async () => { bound = await net().udpBind({ port: 0, scope: 'network' }); return 'bound' }),
  sendFromKept: (host, port) => attempt(async () => { await send(bound, host, port); return 'written' }),
  leaveFrom: (host, port, localPort) => attempt(async () => { const socket = await net().connect({ host, port, localPort }); await socket.close(); return 'open' }),
  listenAt: (address) => attempt(async () => { const server = await net().listen({ port: 0, scope: 'network', address }); await server.close(); return 'listening' }),
  joinFromKept: () => attempt(async () => { await bound.joinGroup('239.255.77.77'); await bound.leaveGroup('239.255.77.77'); return 'joined' }),
  discover: () => attempt(async () => {
    const socket = await net().udpBind({ port: 0, scope: 'local' })
    try { await socket.joinGroup('239.255.77.77'); return 'joined' } finally { await socket.close() }
  }),
  addresses: () => attempt(async () => String((await net().localAddresses()).length)),
  listen: (family) => attempt(async () => { const server = await net().listen({ port: 0, scope: 'network', ...(family === undefined ? {} : { family }) }); await server.close(); return 'listening' }),
  lookup: (hostname) => attempt(async () => { await net().lookup({ hostname }); return 'resolved' }),
  resolve: (hostname) => attempt(async () => { await net().resolve({ hostname, type: 'A' }); return 'resolved' }),
  // Slower than what the browser lets one website ask, so the page is still dialling when its tab closes.
  dialAllTheTime: (host, port) => { setInterval(() => { window.probe.tcp(host, port) }, 10); return 'started' },
  // Tells the website's server what each call answered: a page can be asked nothing from outside while its tab loads another address.
  tryAllTheTime: (host, tcp, udp, name) => {
    const round = async () => {
      const told = { tcp: await window.probe.tcp(host, tcp), datagram: await window.probe.datagram(host, udp), lookup: await window.probe.lookup(name), listen: await window.probe.listen(), bind: await window.probe.bind('network') }
      await fetch('/told', { method: 'POST', body: JSON.stringify(told) }).catch(() => {})
      setTimeout(round, 100)
    }
    round()
    return 'started'
  }
}
`

let socks: Socks5Fixture
let dns: DnsFixture
let site: Website
let siteAsked = 0
let slow: Website
let slowAsked = 0
/** What the page's calls answered, as it tells them itself. */
const told: string[] = []
let tcp: Counting
let tls: Counting
let held: Counting
let through: Counting
let udp: CountingDatagrams
let throughUdp: CountingDatagrams

beforeAll(async () => {
  site = await website((request, response) => {
    siteAsked += 1
    if (request.url === '/told') {
      let body = ''
      request.on('data', (chunk) => { body += String(chunk) }).on('end', () => { told.push(body); response.end() })
      return
    }
    const script = request.url === '/app.js'
    response.writeHead(200, { 'content-type': script ? 'text/javascript' : 'text/html', 'cache-control': 'no-store' })
    response.end(script ? SCRIPT : `<!doctype html><title>${request.headers.host?.startsWith(NEXT) === true ? 'next' : 'sockets'}</title><body><script src="/app.js"></script></body>`)
  })
  slow = await website(() => { slowAsked += 1 })
  dns = await startDnsServer(() => ({ records: [{ type: 1, data: [93, 184, 216, 34] }] }))
  ;[tcp, tls, held, through] = [await counting(), await counting(), await counting(), await counting()]
  ;[udp, throughUdp] = [await countingDatagrams(), await countingDatagrams()]
  const to = (port: number): { host: string, port: number } => ({ host: '127.0.0.1', port })
  socks = await startSocks5Fixture({
    preferAuth: true,
    refuseUnmapped: true,
    names: {
      [`${SITE}:${String(site.port)}`]: to(site.port),
      [`${NEXT}:${String(site.port)}`]: to(site.port),
      [`${SLOW}:${String(slow.port)}`]: to(slow.port),
      [`${String(HERE)}:${String(tcp.port)}`]: to(through.port),
      [`${String(HERE)}:${String(tls.port)}`]: to(through.port),
      [`${String(HERE)}:${String(held.port)}`]: to(through.port),
      [`${NAMED}:${String(tcp.port)}`]: to(through.port),
      [`${String(HERE)}:${String(udp.port)}`]: to(throughUdp.port)
    }
  })
}, 60_000)

afterAll(async () => {
  for (const one of [site, slow, tcp, tls, held, through, udp, throughUdp, socks, dns]) await one.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const url = (host = SITE): string => `http://${host}:${String(site.port)}/`

async function start (): Promise<{ app: ElectronApplication, chrome: Page }> {
  const launched = await launchShell({
    env: { ORIVON_TEST_DNS_SERVERS: dns.server },
    args: [`--host-resolver-rules=MAP ${SITE} 127.0.0.1, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1`],
    seedProfile: async (userDataDir) => {
      writeFileSync(join(userDataDir, 'settings.json'), JSON.stringify({ version: 1, values: { 'network.route.proxy': `127.0.0.1:${String(socks.port)}` } }))
    }
  })
  const lan = [tcp.port, tls.port, held.port].map((port) => `${String(HERE)}:${String(port)}`)
  const connect = [...lan, `${NAMED}:${String(tcp.port)}`, `${RECORDS}:25`]
  const send = [`${String(HERE)}:${String(udp.port)}`]
  const ports = ['1024-65535']
  const manifest = appManifest('tab-tunnel-sockets', { net: { tcp: { connect, listen: { network: ports } }, udp: { bind: { local: ports, network: ports }, send, discovery: true }, https: { connect: lan } } })
  await grantApp(launched.app, new URL(url()).origin, manifest,
    [
      { capability: 'tcp.connect', patterns: connect }, { capability: 'https.connect', patterns: lan }, { capability: 'udp.send', patterns: send },
      { capability: 'udp.bind.local', patterns: ports }, { capability: 'udp.bind.network', patterns: ports }, { capability: 'tcp.listen.network', patterns: ports }, { capability: 'udp.discovery', patterns: [] }
    ])
  // Registered too, so that the tab goes to them in the view it has: a page then runs on in it until the next one answers.
  for (const origin of [new URL(url(NEXT)).origin, `http://${SLOW}:${String(slow.port)}`]) await grantApp(launched.app, origin, manifest, [{ capability: 'tcp.connect', patterns: connect }])
  return launched
}

const open = async (app: ElectronApplication, chrome: Page, others: readonly Page[] = []): Promise<Page> => await openSite(app, chrome, url(), 'sockets', 'probe', others)

async function probe (view: Page, name: string, ...args: ReadonlyArray<string | number>): Promise<string> {
  return await view.evaluate(async ({ method, values }) => await (window as unknown as { probe: Record<string, (...a: unknown[]) => Promise<string>> }).probe[method]?.(...values) as string, { method: name, values: [...args] })
}

const connected = (host: string, port: number): number => socks.requests.filter((request) => request.command === 'connect' && request.destination === host && request.port === port).length
const datagramsThrough = (): number => socks.datagrams.filter((key) => key === `${String(HERE)}:${String(udp.port)}`).length

it('[app:tab-tunnel-carries-the-page-sockets] a website in a tab set to a tunnel reaches a peer only through it: TCP, TLS, a name and a datagram go to the proxy, and a network bind, a network listener, a lookup and a question to this computer\'s DNS servers are refused', async () => {
  expect(HERE, 'this computer has a LAN address for the test to reach').toBeDefined()
  const here = String(HERE)
  const { app, chrome } = await start()
  try {
    await giveProxy(app, chrome)
    const view = await open(app, chrome)
    await probe(view, 'tcp', here, tcp.port)
    await probe(view, 'secure', here, tls.port)
    await probe(view, 'tcp', NAMED, tcp.port)
    await probe(view, 'datagram', here, udp.port)
    const refused = { bind: await probe(view, 'bind', 'network'), listen: await probe(view, 'listen'), lookup: await probe(view, 'lookup', NAMED), resolve: await probe(view, 'resolve', RECORDS) }
    const inIpv6 = [await probe(view, 'bind', 'network', 'ipv6'), await probe(view, 'bind', 'network', 'both'), await probe(view, 'listen', 'ipv6'), await probe(view, 'listen', 'both')]
    expect(inIpv6, 'nor is this computer reached on its IPv6 addresses').toEqual(['denied', 'denied', 'denied', 'denied'])
    expect(await probe(view, 'addresses'), 'and the page is told none of its addresses').toBe('0')
    expect([await probe(view, 'listenAt', CARD ?? here), await probe(view, 'leaveFrom', here, tcp.port, 40_123), await probe(view, 'discover')],
      'nor does it open one it names, leave from a port of its choosing or join a group').toEqual(['denied', 'denied', 'denied'])
    await delay(1000)
    expect({
      direct: { tcp: tcp.connections(), tls: tls.connections(), datagrams: udp.hits(), questions: dns.asked },
      proxy: { tcp: connected(here, tcp.port), tls: connected(here, tls.port), named: connected(NAMED, tcp.port), datagrams: datagramsThrough() },
      refused
    }).toEqual({
      direct: { tcp: 0, tls: 0, datagrams: 0, questions: [] },
      proxy: { tcp: 1, tls: 1, named: 1, datagrams: 1 },
      refused: { bind: 'denied', listen: 'denied', lookup: 'denied', resolve: 'denied' }
    })
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

it('[app:tab-tunnel-carries-the-page-sockets] a page that runs on while its tab loads another address, moves to one or closes still reaches a peer only through the tunnel', async () => {
  const here = String(HERE)
  const { app, chrome } = await start()
  try {
    const plainTab = await activeId(chrome)
    await newTab(chrome)
    await giveProxy(app, chrome)
    const view = await open(app, chrome)
    const direct = tcp.connections()
    const asked = connected(here, tcp.port)

    // The address that never answers: the page typed over is on screen and running meanwhile.
    await probe(view, 'tryAllTheTime', here, tcp.port, udp.port, NAMED)
    await clickAddressBarRetrying(chrome, `http://${SLOW}:${String(slow.port)}/`)
    expect(await waitFor(() => slowAsked > 0), 'the other address is being asked for').toBe(true)
    // The first round to end now began before it.
    const before = told.length
    expect(await waitFor(() => told.length > before + 2, 15_000), 'the page runs on').toBe(true)
    expect(told.slice(before + 1).map((one) => JSON.parse(one) as unknown)).toEqual(told.slice(before + 1).map(() => ({ tcp: 'open', datagram: 'written', lookup: 'denied', listen: 'denied', bind: 'denied' })))
    expect({ tcp: tcp.connections() - direct, datagrams: udp.hits() }, 'nothing left directly while the other address loads').toEqual({ tcp: 0, datagrams: 0 })
    expect(connected(here, tcp.port) - asked).toBeGreaterThan(1)
    await clickAddressBarRetrying(chrome, url(NEXT))
    expect((await waitForTab(chrome, { address: url(NEXT), title: 'next' })).ok, 'the tab moved on').toBe(true)
    expect(tcp.connections() - direct, 'nor while the page gave way to the next').toBe(0)

    const second = await open(app, chrome)
    const dialled = connected(here, tcp.port)
    await probe(second, 'dialAllTheTime', here, tcp.port)
    expect(await waitFor(() => connected(here, tcp.port) - dialled > 20), 'the page dials through the tunnel').toBe(true)
    await chrome.click(`[data-id="${await activeId(chrome)}"] .close`)
    expect(await waitFor(async () => (await tabIds(chrome)).join() === plainTab)).toBe(true)
    await delay(1000)
    expect(tcp.connections() - direct, 'nor while the tab closed').toBe(0)
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

it('[app:tab-tunnel-carries-the-page-sockets] a tab of the same website with no tunnel keeps its sockets and goes on directly, while and after another of its tabs is in a tunnel', async () => {
  const here = String(HERE)
  const { app, chrome } = await start()
  try {
    const plain = await open(app, chrome)
    const plainTab = await activeId(chrome)
    expect(await probe(plain, 'hold', here, held.port)).toBe('open')
    expect(await waitFor(() => held.connections() === 1), 'with no tunnel the socket is direct').toBe(true)
    expect(await probe(plain, 'bindAndKeep')).toBe('bound')

    await newTab(chrome)
    await giveProxy(app, chrome)
    const tunnelled = await open(app, chrome, [plain])
    const [direct, asked, sent] = [tcp.connections(), connected(here, tcp.port), udp.hits()]
    await probe(plain, 'tcp', here, tcp.port)
    await probe(tunnelled, 'tcp', here, tcp.port)
    expect([await probe(tunnelled, 'resolve', RECORDS), dns.asked.length, await probe(plain, 'resolve', RECORDS), dns.asked.length], 'a name is asked of this computer\'s DNS servers for the direct page alone').toEqual(['denied', 0, 'resolved', 1])
    expect([await probe(plain, 'listenAt', CARD ?? here), await probe(plain, 'joinFromKept')], 'the direct page is told of no address that this computer has it, and hears no multicast, meanwhile').toEqual(['unreachable', 'denied'])
    await probe(plain, 'sendFromKept', here, udp.port)
    await delay(1000)
    expect({ direct: tcp.connections() - direct, proxy: connected(here, tcp.port) - asked, datagrams: udp.hits() - sent }, 'each page by its own way').toEqual({ direct: 1, proxy: 1, datagrams: 1 })

    await chrome.click(`[data-id="${await activeId(chrome)}"] .close`)
    expect(await waitFor(async () => (await tabIds(chrome)).join() === plainTab)).toBe(true)
    await probe(plain, 'sendFromKept', here, udp.port)
    await delay(1000)
    expect([await probe(plain, 'listenAt', CARD ?? here), await probe(plain, 'joinFromKept')], 'and has both again').toEqual(CARD === undefined ? ['unreachable', 'unreachable'] : ['listening', 'joined'])
    expect({ closed: held.closed(), datagrams: udp.hits() - sent }, 'and what the direct page opened is as it was').toEqual({ closed: 0, datagrams: 2 })
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

it('[app:tab-tunnel-carries-the-page-sockets] a tab on a tunnel that is gone asks the website nothing, and a tab with no tunnel beside it goes on directly', async () => {
  const here = String(HERE)
  const { app, chrome } = await start()
  try {
    const plain = await open(app, chrome)
    const before = held.closed()
    expect(await probe(plain, 'hold', here, held.port)).toBe('open')
    await newTab(chrome)
    await giveProxy(app, chrome, 't-0123456789abcdef')
    const [asked, direct] = [siteAsked, tcp.connections()]
    await clickAddressBarRetrying(chrome, url())
    await delay(3000)
    expect(siteAsked - asked, 'the website was not asked for its page').toBe(0)
    expect(await probe(plain, 'tcp', here, tcp.port)).toBe('open')
    expect({ direct: tcp.connections() - direct, closed: held.closed() - before }).toEqual({ direct: 1, closed: 0 })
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
  return await viewShowing(app, chrome, url(), 'probe')
}

it('[app:tab-tunnel-carries-the-page-sockets] a website a routed app opened through the tunnel, in a temporary session, is answered no call, so none of its sockets goes direct', async () => {
  const here = String(HERE)
  const { app, chrome } = await start()
  try {
    const view = await openThroughTunnel(app, chrome)
    const before = { direct: tcp.connections(), datagrams: udp.hits(), proxy: connected(here, tcp.port) }
    const refused = [await probe(view, 'tcp', here, tcp.port), await probe(view, 'datagram', here, udp.port), await probe(view, 'listen'), await probe(view, 'lookup', NAMED)]
    await delay(1000)
    expect({ refused, direct: tcp.connections() - before.direct, datagrams: udp.hits() - before.datagrams, proxy: connected(here, tcp.port) - before.proxy })
      .toEqual({ refused: ['denied', 'denied', 'denied', 'denied'], direct: 0, datagrams: 0, proxy: 0 })
  } finally {
    await closeElectron(app)
  }
}, 3 * QA_TEST_TIMEOUT_MS)
