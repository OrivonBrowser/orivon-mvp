// A name a protocol serves, written with the DNS root dot (`vitalik.eth.`), is a host of its own to Chromium: the resolver
// rule that sends `*.eth` to the verifier does not match it, and neither does a proxy's bypass rule for `*.eth`. Left alone
// it would be looked up by Chromium's own resolver, or handed to a proxy or a tunnel's far end, and so leave this computer.
// The proof is Chromium's own record, the net log, not the page's outcome: a run with no host-resolution event for the
// name and no proxy asked to tunnel to it never sent it anywhere. The launch hides every name that does not end in a dot
// (`ALL_BUT_ROOT_DOT_RESOLVER`), because the usual hermetic rule would turn the root-dot spelling into "not found" before a
// leak could show; a control in each run proves the log sees the requests and the dotless name still loads. A host with two
// trailing dots (`vitalik.eth..`) is no rule's to list: Chromium makes no lookup for it, and a front refuses it. A session that
// follows the computer sends every root-dot spelling to the name front, the only proxy the name is asked of, and the front
// refuses it: a tab ends in the tunnel's refusal. A session on a tunnel of its own sends it to that tunnel's front, which refuses it too. The
// shell's own `resolveHost` is not probed: it is a host-resolution call that no proxy, script or front sees, and Orivon makes none for such a name.
// The page of a package's sealed host (the ENS resolver, the Swarm node) is a session of its own that Orivon points at a port nothing listens on, so it answers every address with that port, an ordinary site included.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/web3/e2e-eth-root-dot-names.test.ts
import { createServer as createHttpServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { startSocks5Fixture } from '../../src/broker/route/tests/socks5-fixture.test-helpers.js'
import type { Socks5Fixture } from '../../src/broker/route/tests/socks5-fixture.test-helpers.js'
import { startFixtureGateway } from '../apps/ipfs-gateway/gateway.mjs'
import { ipfsGatewayEnv, READER_HOST, startNamedGateway, tunnelGatewayNames } from '../support/ipfs-gateway-names.js'
import { assertNoElectronSurvivors, launchElectron } from '../support/launch-electron.mjs'
import { closeElectronApp } from '../support/e2e-helpers.js'
import { findChrome, waitFor } from '../support/smoke-helpers.mjs'
import { bridgePort, exactly, gnomeProxy, launchWithoutDesktop, loadFailures, nameFrontAnswer, proxyEnvironment, recordLoadFailures, startLoggingProxy, visitReporting, waitForAnswer } from './system-proxy-support.js'
import type { LoggingProxy, Visit } from './system-proxy-support.js'
import { ALL_BUT_ROOT_DOT_RESOLVER, isPackageHostPage, readNetLog, SHUT, startNetLog, stopNetLog } from './root-dot-support.js'
import type { NetLogFacts } from './root-dot-support.js'

const LINUX = process.platform === 'linux'
const SETUP_TIMEOUT_MS = 300_000
/** Every root-dot name this run asks for holds this, so the net log is searched for one word; the name with two dots holds the other. */
const MARK = 'rootdot-'
const DOUBLE_MARK = 'dotdot-'
const named = (text: string): boolean => text.includes(MARK) || text.includes(DOUBLE_MARK)
const SITE = { 'index.html': '<!doctype html><meta charset="utf-8"><title>verified fixture</title><body>verified</body>' }
const ORDINARY_ORIGIN = 'http://ordinary.test:8080'
const ORDINARY = `${ORDINARY_ORIGIN}/`
const ORDINARY_TITLE = 'ordinary via the tunnel'
/** The root-dot spelling under each suffix a protocol serves: a top-level domain, and the suffix every address scheme shares. */
const MAIN_FRAME_NAMES = [`https://${MARK}main.eth./`, `https://${MARK}main.ipfs.orivon./`]
/** Chromium's name for a request that failed to resolve. */
/** What the name front's refusal of a tunnel to a root-dot name comes to in Chromium. */
const REFUSED_TUNNEL = 'ERR_TUNNEL_CONNECTION_FAILED'

/**
 * A page that asks for the root-dot spelling in every way a page can: a picture, a script's `fetch` and WebSocket, and a hint
 * to connect ahead. The name with two dots, which no bypass rule lists, is asked for as a picture, a `fetch`, a `wss:` socket
 * and a plain `ws:` one. It retitles itself once its requests have ended.
 */
const PAGE = `<!doctype html><meta charset="utf-8"><title>asking</title>
<link rel="preconnect" href="https://${MARK}preconnect.eth."><link rel="dns-prefetch" href="//${MARK}prefetch.eth.">
<img src="https://${MARK}image.eth./a.png"><img src="https://${MARK}image.ipfs.orivon./a.png"><img src="https://${DOUBLE_MARK}double.eth../a.png">
<script>
const socketEnds = (address) => new Promise((done) => { const socket = new WebSocket(address); socket.onclose = socket.onerror = () => { done() } })
Promise.allSettled([
  fetch('https://${MARK}fetch.eth./a'), socketEnds('wss://${MARK}socket.eth./'),
  fetch('https://${DOUBLE_MARK}fetch.eth../a'), socketEnds('wss://${DOUBLE_MARK}secure-socket.eth../'), socketEnds('ws://${DOUBLE_MARK}plain-socket.eth../')
]).then(() => { document.title = 'rootdot settled' })
</script>`

let scratch = ''
let gateway: Awaited<ReturnType<typeof startFixtureGateway>>
let pageServer: Server
let pageUrl = ''

beforeAll(async () => {
  scratch = mkdtempSync(join(tmpdir(), 'orivon-root-dot-'))
  gateway = await startNamedGateway({ site: SITE })
  pageServer = createHttpServer((request, response) => {
    if (request.url === '/favicon.ico') { response.writeHead(404).end(); return }
    response.writeHead(200, { 'content-type': 'text/html' }).end(PAGE)
  })
  await new Promise<void>((resolve) => { pageServer.listen(0, '127.0.0.1', resolve) })
  pageUrl = `http://127.0.0.1:${String((pageServer.address() as AddressInfo).port)}/`
})

afterAll(async () => {
  await new Promise<void>((resolve) => { pageServer.close(() => { resolve() }); pageServer.closeAllConnections() })
  await gateway.close()
  rmSync(scratch, { recursive: true, force: true })
  expect(await assertNoElectronSurvivors()).toEqual([])
})

interface Running { app: ElectronApplication, chrome: Page }

/** A shell whose verifier host is up, launched with no desktop in its environment and `env` on top of it. */
async function launchShell (env: Record<string, string>, seedProfile?: (dir: string) => void): Promise<Running> {
  const app = await launchWithoutDesktop(async () => await launchElectron({
    appPath: '.',
    args: [ALL_BUT_ROOT_DOT_RESOLVER],
    env: {
      ORIVON_TEST_ETH_FIXTURES: JSON.stringify({ 'fixture.eth': `ipfs://${gateway.roots['site']!}` }),
      ...ipfsGatewayEnv(gateway),
      ...env
    },
    ...(seedProfile === undefined ? {} : { seedProfile })
  }))
  const listening = await waitFor(async () => await app.evaluate(() => { const seam = (globalThis as { __orivonDevEthFixtures?: { listening: boolean, start?: () => void } }).__orivonDevEthFixtures; seam?.start?.(); return seam?.listening === true }), 30_000)
  if (!listening) throw new Error('the verifier host never reported listening')
  await recordLoadFailures(app)
  return { app, chrome: findChrome(app) }
}

interface Probe {
  /** What each live session reports as the proxy for the root-dot name, and for an ordinary one. */
  readonly sessions: Record<string, string>
  readonly ordinarySessions: Record<string, string>
  /** What the shell's own requests for the root-dot name come to: the error's text, or `answered`. */
  readonly own: Record<string, string>
}

/** Asks, from main, what every session that exists makes of a root-dot name: the default one and the one of each page in a tab. The shell's own windows are left out: they load nothing of anyone's, and no request for a name is made through their session. */
async function probe (app: ElectronApplication, rootDot: string, ordinary: string): Promise<Probe> {
  return await app.evaluate(async ({ net, session, webContents }, { target, plain }) => {
    const live = new Map<string, Electron.Session>([['default', session.defaultSession]])
    for (const contents of webContents.getAllWebContents()) if (!contents.getURL().startsWith('orivon-shell:') && ![...live.values()].includes(contents.session)) live.set(`session of a page at ${contents.getURL()}`, contents.session)
    const sessions: Record<string, string> = {}
    const ordinarySessions: Record<string, string> = {}
    for (const [name, one] of live) {
      sessions[name] = await one.resolveProxy(target)
      ordinarySessions[name] = await one.resolveProxy(plain)
    }
    const asked: Array<[string, () => Promise<unknown>]> = [['net.fetch', async () => await net.fetch(target)]]
    for (const [name, one] of live) asked.push([name, async () => await one.fetch(target)])
    const own: Record<string, string> = {}
    for (const [name, ask] of asked) {
      try { await ask(); own[name] = 'answered' } catch (error) { own[name] = String(error) }
    }
    return { sessions, ordinarySessions, own }
  }, { target: rootDot, plain: ordinary })
}

interface Facts {
  readonly control: Visit
  readonly main: Visit[]
  readonly page: Visit
  readonly sessions: Record<string, string>
  readonly ordinarySessions: Record<string, string>
  readonly own: Record<string, string>
  /** The net log for the names with one root dot, and for the name with two. */
  readonly log: NetLogFacts
  readonly double: NetLogFacts
  /** The net log for the dotless control: proof that it covers the run when Orivon cancels a request before it is sent. */
  readonly controlLog: NetLogFacts
  readonly failures: string[]
}

/** Asks for the root-dot spelling every way the shell and a page can, with the net log recording, and reads the log. */
async function ask ({ app, chrome }: Running, name: string): Promise<Facts> {
  const path = join(scratch, `${name}-net.json`)
  await startNetLog(app, path)
  const control = await visitReporting(app, chrome, 'https://fixture.eth/', 'verified fixture')
  const main: Visit[] = []
  for (const url of MAIN_FRAME_NAMES) main.push(await visitReporting(app, chrome, url, 'never shown'))
  const page = await visitReporting(app, chrome, pageUrl, 'rootdot settled')
  await new Promise((resolve) => { setTimeout(resolve, 1_500) })
  const { sessions, ordinarySessions, own } = await probe(app, `https://${MARK}own.eth./`, ORDINARY)
  await new Promise((resolve) => { setTimeout(resolve, 500) })
  await stopNetLog(app)
  const facts: Facts = { control, main, page, sessions, ordinarySessions, own, log: await readNetLog(path, MARK), double: await readNetLog(path, DOUBLE_MARK), controlLog: await readNetLog(path, 'fixture.eth'), failures: await loadFailures(app) }
  console.log(`[root-dot] ${name}: ${JSON.stringify(facts)}`)
  return facts
}

/**
 * What a launch on a tunnel of its own must show: the dotless name loads, no root-dot name is looked up, the tunnel's front is asked
 * for each root-dot name and refuses it, and nothing the shell asks for it is answered. The caller reads the tunnel's own record to
 * show that none of them went further.
 */
function expectNothingLeft (facts: Facts): void {
  expect(facts.control.result, JSON.stringify(facts.control)).toBe('page')
  expect(facts.log.requests, 'the net log saw the requests for the root-dot names').toBeGreaterThan(0)
  expect(facts.log.lookups, 'host-resolution events for a root-dot name').toEqual([])
  expect(facts.log.tunnelled.length, 'the tunnel\'s front was asked to tunnel to the root-dot names, and refused').toBeGreaterThan(0)
  expect(facts.double.requests, 'the net log saw the request for the name with two dots').toBeGreaterThan(0)
  expect(facts.double.lookups, 'host-resolution events for the name with two dots').toEqual([])
  expect(facts.page.result, JSON.stringify(facts.page)).toBe('page')
  for (const [asked, outcome] of Object.entries(facts.own)) expect(outcome, `the shell's own request: ${asked}`).not.toBe('answered')
}

/** A root-dot name in a tab ends in the refusal of the front of the tunnel its session is on, never served, and no session answers it with anything but a front of Orivon's, never `DIRECT`. */
function expectRefusedByTheTunnelsFront (facts: Facts): void {
  for (const visit of facts.main) expect(visit, JSON.stringify(visit)).toMatchObject({ result: 'error', error: REFUSED_TUNNEL })
  for (const [kind, answer] of Object.entries(facts.sessions)) expect(answer, kind).toMatch(/^PROXY 127\.0\.0\.1:\d+$/)
}

/**
 * What a launch whose default session follows the computer must show: the dotless name loads, no root-dot name is looked up,
 * and the name front is asked to tunnel to them, the one proxy that is, and refuses; so nothing the shell asks for a root-dot
 * name is answered. What a proxy or a tunnel beyond the front heard is the caller's to read from its own record.
 */
function expectOnlyTheNameFrontAsked (facts: Facts): void {
  expect(facts.control.result, JSON.stringify(facts.control)).toBe('page')
  expect(facts.log.requests, 'the net log saw the requests for the root-dot names').toBeGreaterThan(0)
  expect(facts.log.lookups, 'host-resolution events for a root-dot name').toEqual([])
  expect(facts.log.tunnelled.length, 'the name front was asked to tunnel to the root-dot names').toBeGreaterThan(0)
  expect(facts.double.requests, 'the net log saw the request for the name with two dots').toBeGreaterThan(0)
  expect(facts.double.lookups, 'host-resolution events for the name with two dots').toEqual([])
  expect(facts.page.result, JSON.stringify(facts.page)).toBe('page')
  expect(facts.own['net.fetch'], 'the shell\'s own request for a root-dot name').toContain(REFUSED_TUNNEL)
  for (const [asked, outcome] of Object.entries(facts.own)) expect(outcome, `the shell's own request: ${asked}`).not.toBe('answered')
}

/** A root-dot name in a tab ends in the name front's refusal, never served; the default session answers the name front, and every session answers a front of Orivon's, never `DIRECT`. */
function expectRefusedByTheNameFront (facts: Facts, nameFront: string): void {
  for (const visit of facts.main) expect(visit, JSON.stringify(visit)).toMatchObject({ result: 'error', error: REFUSED_TUNNEL })
  expect(facts.sessions['default'], 'the default session').toBe(nameFront)
  for (const [kind, answer] of Object.entries(facts.sessions)) expect(answer, kind).toMatch(/^PROXY 127\.0\.0\.1:\d+$/)
}

/** A server that answers for `ordinary.test`, which a SOCKS5 fixture maps to. */
async function startOrdinary (): Promise<Server> {
  const server = createHttpServer((_request, response) => { response.writeHead(200, { 'content-type': 'text/html' }).end(`<!doctype html><title>${ORDINARY_TITLE}</title><body>tunnel</body>`) })
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  return server
}

async function stopOrdinary (server: Server): Promise<void> {
  await new Promise<void>((resolve) => { server.close(() => { resolve() }); server.closeAllConnections() })
}

describe('no proxy at all', () => {
  let running: Running
  let facts: Facts
  let nameFront = ''

  beforeAll(async () => {
    running = await launchShell({})
    nameFront = await nameFrontAnswer(running.app)
    facts = await ask(running, 'no proxy')
  }, SETUP_TIMEOUT_MS)

  afterAll(async () => { await closeElectronApp(running.app) })

  it('no root-dot name is looked up, in a tab, a page, or the shell\'s own request, and only the name front is asked for one; the dotless name still loads', () => {
    expectOnlyTheNameFrontAsked(facts)
  })

  it('a root-dot name in a tab is refused by the name front, never served, and the session answers the front', () => {
    expectRefusedByTheNameFront(facts, nameFront)
  })
})

describe('the whole browser on a SOCKS5 tunnel', () => {
  let running: Running
  let socks: Socks5Fixture
  let ordinaryServer: Server
  let facts: Facts
  let ordinary: Visit

  beforeAll(async () => {
    ordinaryServer = await startOrdinary()
    socks = await startSocks5Fixture({ preferAuth: true, refuseUnmapped: true, names: { ...tunnelGatewayNames(gateway), 'ordinary.test:8080': { host: '127.0.0.1', port: (ordinaryServer.address() as AddressInfo).port } } })
    running = await launchShell({}, (dir) => {
      writeFileSync(join(dir, 'settings.json'), JSON.stringify({ version: 1, values: { 'network.route.proxy': `127.0.0.1:${String(socks.port)}`, 'network.tunnel.everywhere': true } }))
    })
    ordinary = await visitReporting(running.app, running.chrome, ORDINARY, ORDINARY_TITLE)
    facts = await ask(running, 'socks5 tunnel')
  }, SETUP_TIMEOUT_MS)

  afterAll(async () => {
    await closeElectronApp(running.app)
    await socks.close()
    await stopOrdinary(ordinaryServer)
  })

  it('an ordinary site goes through the tunnel, so what follows is asked of a browser that is on it', () => {
    expect(ordinary.result).toBe('page')
    expect(socks.requests.some((request) => request.destination === 'ordinary.test')).toBe(true)
    expect(facts.ordinarySessions['default']).toMatch(/^PROXY /)
  })

  it('the IPFS reader, which the control name is read through, asked its gateway through the tunnel', () => {
    expect(socks.requests.some((request) => request.destination === READER_HOST), JSON.stringify(socks.requests.map((request) => request.destination))).toBe(true)
  })

  it('no root-dot name reaches the tunnel, in the net log or the tunnel\'s own record', () => {
    expectNothingLeft(facts)
    expect(socks.requests.filter((request) => named(request.destination))).toEqual([])
    expect(socks.datagrams.filter(named)).toEqual([])
  })

  it('a root-dot name in a tab is refused by the tunnel\'s front, which never sends it on, and every session answers a front', () => {
    expectRefusedByTheTunnelsFront(facts)
  })
})

describe('a website routed through a SOCKS5 tunnel of its own', () => {
  let running: Running
  let socks: Socks5Fixture
  let ordinaryServer: Server
  let facts: Facts
  let ordinary: Visit
  let nameFront = ''

  beforeAll(async () => {
    ordinaryServer = await startOrdinary()
    socks = await startSocks5Fixture({ preferAuth: true, refuseUnmapped: true, names: { 'ordinary.test:8080': { host: '127.0.0.1', port: (ordinaryServer.address() as AddressInfo).port } } })
    running = await launchShell({}, (dir) => {
      writeFileSync(join(dir, 'settings.json'), JSON.stringify({ version: 1, values: { 'network.route.proxy': `127.0.0.1:${String(socks.port)}` } }))
      writeFileSync(join(dir, 'routes.json'), JSON.stringify({ version: 1, profiles: 1, kinds: 1, origins: [ORDINARY_ORIGIN], via: { [ORDINARY_ORIGIN]: 'socks5' }, off: [], apart: [], apartProxy: [], apartDirect: [] }))
    })
    ordinary = await visitReporting(running.app, running.chrome, ORDINARY, ORDINARY_TITLE)
    nameFront = await nameFrontAnswer(running.app)
    facts = await ask(running, 'website tunnel')
  }, SETUP_TIMEOUT_MS)

  afterAll(async () => {
    await closeElectronApp(running.app)
    await socks.close()
    await stopOrdinary(ordinaryServer)
  })

  it('the website goes through its own tunnel, so what follows is asked of a session that is on it', () => {
    expect(ordinary.result).toBe('page')
    expect(socks.requests.some((request) => request.destination === 'ordinary.test')).toBe(true)
    expect(Object.values(facts.ordinarySessions).some((answer) => /^PROXY /.test(answer)), JSON.stringify(facts.ordinarySessions)).toBe(true)
  })

  it('no root-dot name reaches the tunnel, from the session of any profile: only the name front is asked for one', () => {
    expectOnlyTheNameFrontAsked(facts)
    expect(socks.requests.filter((request) => named(request.destination))).toEqual([])
    expect(socks.datagrams.filter(named)).toEqual([])
  })

  it('a root-dot name in a tab is refused by the name front, and the session of the tunnelled website answers its own front for it, never DIRECT', () => {
    expectRefusedByTheNameFront(facts, nameFront)
    expect(Object.values(facts.sessions).filter((answer) => answer !== nameFront).length, JSON.stringify(facts.sessions)).toBeGreaterThan(0)
  })
})

/**
 * Behind a proxy Orivon copied, the root-dot name and the one with two dots go to the name front, as the dotless one does, and
 * the front refuses them: the copied proxy is never asked, and an ordinary site still follows it.
 */
function expectRefusedByTheFrontBehindACopiedProxy (facts: Facts, proxy: LoggingProxy, nameFront: string): void {
  expect(facts.controlLog.requests, 'the net log covers the run').toBeGreaterThan(0)
  expectOnlyTheNameFrontAsked(facts)
  expect(proxy.seen.filter(named), 'the copied proxy heard a root-dot name').toEqual([])
  expectRefusedByTheNameFront(facts, nameFront)
  expect(Object.values(facts.ordinarySessions).length, 'sessions asked about an ordinary site').toBeGreaterThan(0)
  for (const [kind, answer] of Object.entries(facts.ordinarySessions)) expect(answer, `${kind} follows the copied proxy for an ordinary site`).toMatch(/^PROXY /)
}

describe.skipIf(!LINUX)('a computer whose desktop carries a proxy that excepts the names', () => {
  let proxy: LoggingProxy
  let running: Running
  let facts: Facts
  let nameFront = ''

  beforeAll(async () => {
    proxy = await startLoggingProxy({ content: gateway })
    proxy.serve('ordinary.test:8080', 'ordinary via the proxy')
    running = await launchShell(gnomeProxy(mkdtempSync(join(scratch, 'desktop-')), proxy.port, ['localhost', '127.0.0.0/8', '::1', '*.eth', '*.orivon']).env)
    nameFront = await nameFrontAnswer(running.app)
    facts = await ask(running, 'desktop proxy')
  }, SETUP_TIMEOUT_MS)

  afterAll(async () => {
    await closeElectronApp(running.app)
    await proxy.close()
  })

  it('a root-dot name goes to the name front like the dotless one, is refused there, and never reaches the proxy', () => {
    expectRefusedByTheFrontBehindACopiedProxy(facts, proxy, nameFront)
  })
})

describe.skipIf(!LINUX)('a computer whose environment carries a proxy', () => {
  let proxy: LoggingProxy
  let running: Running
  let facts: Facts
  let bridge = ''

  beforeAll(async () => {
    proxy = await startLoggingProxy({ content: gateway })
    running = await launchShell(proxyEnvironment(proxy.url))
    bridge = `PROXY 127.0.0.1:${String(await bridgePort(running.app))}`
    await waitForAnswer(running.app, ORDINARY, exactly(bridge), 60_000)
    facts = await ask(running, 'environment proxy')
  }, SETUP_TIMEOUT_MS)

  afterAll(async () => {
    await closeElectronApp(running.app)
    await proxy.close()
  })

  it('a root-dot name goes to the bridge, which refuses it as the name front does, and the computer\'s proxy is never asked about it', () => {
    expect(facts.controlLog.requests, 'the net log covers the run').toBeGreaterThan(0)
    expectOnlyTheNameFrontAsked(facts)
    expect(proxy.seen.filter(named), 'the computer\'s proxy heard a root-dot name').toEqual([])
    expectRefusedByTheNameFront(facts, bridge)
    for (const [kind, answer] of Object.entries(facts.ordinarySessions)) expect(answer, `${kind} sends an ordinary site to the bridge, or to nothing in the page of a package's sealed host`).toBe(isPackageHostPage(kind) ? SHUT : bridge)
  })
})
