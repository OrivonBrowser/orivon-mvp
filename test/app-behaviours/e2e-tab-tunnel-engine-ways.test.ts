// Everything the engine itself lets a page of a website send, from a tab set to a tunnel: requests of every kind, hints,
// speculation rules, reports, workers, a download, WebTransport and WebRTC. Each names a host of its own. A direct request for any of them lands
// on one server and a tunnelled one on another, so each way is seen to go through the tunnel or to go nowhere; the engine's own
// log says that no name of theirs was looked up on this computer.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/app-behaviours/e2e-tab-tunnel-engine-ways.test.ts
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import type { RequestListener } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { startSocks5Fixture } from '../../src/broker/route/tests/socks5-fixture.test-helpers.js'
import type { Socks5Fixture } from '../../src/broker/route/tests/socks5-fixture.test-helpers.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { delay, waitFor } from '../support/smoke-helpers.mjs'
import { readNetLog, startNetLog, stopNetLog } from '../web3/root-dot-support.js'
import { counting, countingDatagrams, giveProxy, HERE, newTab, openSite, website } from './tab-tunnel-support.js'
import type { Counting, CountingDatagrams, Website } from './tab-tunnel-support.js'

const SITE = 'site.ways.test'
/** A TURN server named by the page, reached over TCP. A look-up on this computer answers loopback, where a server counts; one left to the tunnel lands elsewhere. */
const TURN = 'turn.ways.test'
/** What the page's speculation rules have the engine fetch ahead: from its own site, and from another, which the engine fetches apart from the page's session. */
const AHEAD = ['ahead.ways.test', 'ahead-elsewhere.other.test'] as const
/** The ways that send a request, each at a host of its own (`fetch.ways.test`, ...). */
const REQUESTS = ['fetch', 'websocket', 'eventsource', 'beacon', 'ping', 'image', 'preconnect', 'prefetch', 'frame', 'download', 'csp-report', 'worker', 'sharedworker', 'serviceworker', 'keepalive', 'style-font', 'media', 'form'] as const

const script = (port: number, peer: string, turn: string): string => `
const at = (way, path = '/') => 'http://' + way + '.ways.test:${String(port)}' + path
const add = (name, set) => { const element = document.createElement(name); Object.assign(element, set); document.body.appendChild(element); return element }
window.ways = {
  start: async () => {
    fetch(at('fetch'), { mode: 'no-cors' }).catch(() => {})
    fetch(at('keepalive'), { mode: 'no-cors', keepalive: true }).catch(() => {})
    new WebSocket(at('websocket').replace('http', 'ws'))
    new EventSource(at('eventsource'))
    navigator.sendBeacon(at('beacon'), 'x')
    add('a', { href: '#here', ping: at('ping'), textContent: 'x' }).click()
    add('img', { src: at('image') })
    add('link', { rel: 'preconnect', href: at('preconnect') })
    add('link', { rel: 'prefetch', href: at('prefetch') })
    add('link', { rel: 'dns-prefetch', href: '//hinted.localhost' })
    add('iframe', { src: at('frame') })
    add('video', { src: at('media') })
    add('style', { textContent: '@font-face { font-family: far; src: url(' + at('style-font') + ') } body { font-family: far }' })
    add('a', { href: at('download', '/file.bin'), download: 'file.bin' }).click()
    add('iframe', { name: 'posted' })
    const form = add('form', { method: 'post', action: at('form'), target: 'posted' })
    form.submit()
    add('img', { src: 'http://blocked.localhost/' })
    const task = "fetch(" + JSON.stringify(at('WAY')) + ", { mode: 'no-cors' }).catch(() => {})"
    new Worker(URL.createObjectURL(new Blob([task.replace('WAY', 'worker')])))
    new SharedWorker(URL.createObjectURL(new Blob([task.replace('WAY', 'sharedworker')])))
    window.ways.ahead()
    return true
  },
  ahead: () => { add('script', { type: 'speculationrules', textContent: JSON.stringify({
    prefetch: [{ urls: ${JSON.stringify(AHEAD.map((host) => `http://${host}:${String(port)}/`))}, eagerness: 'immediate' }],
    prerender: [{ urls: ['/prerendered'], eagerness: 'immediate' }]
  }) }) },
  service: async () => { try { await navigator.serviceWorker.register('/sw.js'); return 'registered' } catch (error) { return String(error) } },
  transport: async (address) => { try { const transport = new WebTransport('https://' + address + '/'); await transport.ready; return 'open' } catch (error) { return 'refused' } },
  peer: async () => {
    const seen = []
    const peer = new RTCPeerConnection({ iceServers: [
      { urls: 'stun:${peer}' }, { urls: ['turn:${peer}', 'turn:${turn}?transport=tcp'], username: 'u', credential: 'c' }
    ] })
    peer.onicecandidate = (event) => { if (event.candidate !== null) seen.push(event.candidate.candidate) }
    peer.createDataChannel('one')
    await peer.setLocalDescription(await peer.createOffer())
    await new Promise((resolve) => { const done = () => { if (peer.iceGatheringState === 'complete') resolve(undefined) }; peer.onicegatheringstatechange = done; done(); setTimeout(resolve, 8000) })
    return seen
  }
}
`

let socks: Socks5Fixture
let directly: Website
let tunnelled: Website
let udp: CountingDatagrams
let turn: Counting
let throughTurn: Counting
const seen = { directly: new Set<string>(), tunnelled: new Set<string>() }

function answering (log: Set<string>, port: () => number): RequestListener {
  return (request, response) => {
    const way = (request.headers.host ?? '').split('.')[0] ?? ''
    if (way !== 'site') {
      log.add(way)
      const file = request.url === '/file.bin'
      response.writeHead(200, { 'content-type': file ? 'application/octet-stream' : 'text/plain', 'cache-control': 'no-store', 'access-control-allow-origin': '*', ...(file ? { 'content-disposition': 'attachment; filename=file.bin' } : {}) })
      response.end('x')
      return
    }
    if (request.url === '/prerendered') log.add('prerendered')
    const served: Record<string, readonly [string, string]> = {
      '/app.js': ['text/javascript', script(port(), `${String(HERE)}:${String(udp.port)}`, `${TURN}:${String(turn.port)}`)],
      '/sw.js': ['text/javascript', `self.addEventListener('install', (event) => { event.waitUntil(fetch('http://serviceworker.ways.test:${String(port())}/', { mode: 'no-cors' }).catch(() => {})) })`]
    }
    const [type, body] = served[request.url ?? ''] ?? ['text/html', '<!doctype html><title>ways</title><body><script src="/app.js"></script></body>']
    response.writeHead(200, { 'content-type': type, 'cache-control': 'no-store', 'content-security-policy': `img-src http://*.ways.test:${String(port())}; report-uri http://csp-report.ways.test:${String(port())}/` })
    response.end(body)
  }
}

beforeAll(async () => {
  udp = await countingDatagrams()
  ;[turn, throughTurn] = [await counting(), await counting()]
  directly = await website(answering(seen.directly, () => directly.port))
  tunnelled = await website(answering(seen.tunnelled, () => directly.port))
  for (const [one, log] of [[directly, seen.directly], [tunnelled, seen.tunnelled]] as const) one.server.on('upgrade', (_request, socket) => { log.add('websocket'); socket.destroy() })
  const names = [SITE, ...AHEAD, ...REQUESTS.map((way) => `${way}.ways.test`)]
  socks = await startSocks5Fixture({
    preferAuth: true,
    refuseUnmapped: true,
    names: { ...Object.fromEntries(names.map((name) => [`${name}:${String(directly.port)}`, { host: '127.0.0.1', port: tunnelled.port }])), [`${TURN}:${String(turn.port)}`]: { host: '127.0.0.1', port: throughTurn.port } }
  })
}, 60_000)

afterAll(async () => {
  for (const one of [socks, directly, tunnelled, udp, turn, throughTurn]) await one.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

it('[app:tab-tunnel-carries-every-engine-request] a page in a tab set to a tunnel sends nothing directly by any way the engine gives it, and has no name looked up on this computer', async () => {
  expect(HERE, 'this computer has a LAN address for the test to reach').toBeDefined()
  const dir = mkdtempSync(join(tmpdir(), 'orivon-engine-ways-'))
  const log = join(dir, 'net.json')
  const url = `http://${SITE}:${String(directly.port)}/`
  const { app, chrome } = await launchShell({
    // A page over plain http gets the features a secure one has; `*.localhost` is resolved by the engine itself, in its log and with no packet.
    args: [`--host-resolver-rules=MAP *.ways.test 127.0.0.1, MAP *.other.test 127.0.0.1, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE *.localhost, EXCLUDE ${String(HERE)}`, `--unsafely-treat-insecure-origin-as-secure=${[url, ...AHEAD.map((host) => `http://${host}:${String(directly.port)}/`)].map((one) => new URL(one).origin).join(',')}`],
    seedProfile: async (userDataDir) => {
      writeFileSync(join(userDataDir, 'settings.json'), JSON.stringify({ version: 1, values: { 'network.route.proxy': `127.0.0.1:${String(socks.port)}`, 'downloads.folder': dir } }))
    }
  })
  try {
    await startNetLog(app, log)
    await giveProxy(app, chrome)
    const view = await openSite(app, chrome, url, 'ways', 'ways')
    await view.evaluate(async () => await (window as unknown as { ways: { start: () => Promise<boolean> } }).ways.start())
    const service = await view.evaluate(async () => await (window as unknown as { ways: { service: () => Promise<string> } }).ways.service())
    const transport = await view.evaluate(async (address) => await (window as unknown as { ways: { transport: (a: string) => Promise<string> } }).ways.transport(address), `${String(HERE)}:${String(udp.port)}`)
    const candidates = await view.evaluate(async () => await (window as unknown as { ways: { peer: () => Promise<string[]> } }).ways.peer())
    await waitFor(() => seen.tunnelled.size >= REQUESTS.length - 1, 15_000)
    await delay(2000)
    await stopNetLog(app)

    const lookups = async (name: string): Promise<number> => (await readNetLog(log, name)).lookups.length
    const facts = {
      directly: [...seen.directly].sort(),
      notSeen: REQUESTS.filter((way) => !seen.tunnelled.has(way)),
      service, transport, candidates, datagrams: udp.hits(),
      lookups: { requests: await lookups('.ways.test') + await lookups('.other.test'), hint: await lookups('hinted.localhost') },
      turn: { lookedUpHere: turn.connections() > 0, tunnelled: throughTurn.connections() > 0 },
      ahead: ['ahead', 'prerendered', 'ahead-elsewhere'].filter((way) => seen.tunnelled.has(way))
    }
    console.log('[engine-ways]', JSON.stringify(facts))
    expect(facts).toEqual({
      directly: [],
      // A preconnect opens a connection and sends no request on it.
      notSeen: ['preconnect'],
      service: 'registered', transport: 'refused', candidates: [], datagrams: 0,
      lookups: { requests: 0, hint: 0 },
      turn: { lookedUpHere: false, tunnelled: true },
      // The engine makes none from another site while the page's session has a proxy.
      ahead: ['ahead', 'prerendered']
    })

    // The same peer connection from a tab with no tunnel: what is counted above would have shown.
    await newTab(chrome)
    const plain = await openSite(app, chrome, url, 'ways', 'ways', [view])
    const found = await plain.evaluate(async () => await (window as unknown as { ways: { peer: () => Promise<string[]> } }).ways.peer())
    expect({ candidates: found.length > 0, datagrams: udp.hits() > 0, turn: turn.connections() > 0 }).toEqual({ candidates: true, datagrams: true, turn: true })
    // And the same rules, which the engine does act on.
    await plain.evaluate(() => { (window as unknown as { ways: { ahead: () => void } }).ways.ahead() })
    await waitFor(() => ['ahead', 'prerendered', 'ahead-elsewhere'].every((way) => seen.directly.has(way)), 10_000)
    expect([...seen.directly]).toEqual(expect.arrayContaining(['ahead', 'prerendered', 'ahead-elsewhere']))
  } finally {
    await closeElectron(app)
    rmSync(dir, { recursive: true, force: true })
  }
}, QA_TEST_TIMEOUT_MS)
