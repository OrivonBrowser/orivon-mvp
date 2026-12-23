// A namespace a resolver installed while the browser runs serves (here `.fixturens`) is served and refused exactly as `.eth` is: the name
// written with the DNS root dot (`name.fixturens.`) is no clause's `*.fixturens` and no bypass rule's, so it would be looked up by Chromium's
// own resolver, or handed to a proxy or a tunnel's far end, unless every session sent it to a front, which refuses it. The proof is Chromium's
// own record, the net log, as in `e2e-eth-root-dot-names`: no host-resolution event for the name and no proxy of the computer asked to tunnel
// to it, with a dotless control in each run to show the log sees the requests and the resolver answers. Every session's answer for the root-dot
// spelling is the listener that carries the others, never `DIRECT`, whatever carries the traffic.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/web3/e2e-live-namespace-root-dot-names.test.ts
import { createServer as createHttpServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { startSocks5Fixture } from '../../src/broker/route/tests/socks5-fixture.test-helpers.js'
import type { Socks5Fixture } from '../../src/broker/route/tests/socks5-fixture.test-helpers.js'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { findChrome } from '../support/smoke-helpers.mjs'
import { closeElectronApp } from '../support/e2e-helpers.js'
import { stubNativeDialogs } from '../support/question-support.js'
import { fixturensResolverFiles } from '../apps/integrations/fixturens-resolver/site.mjs'
import { installResolver } from '../integrations/resolver-install-support.js'
import { launchPhase, ownedByPublisher, pageAnswer, rigRootsOf, startRig, tunnelNamesOf } from './app-update-support.js'
import type { Rig } from './app-update-support.js'
import { withDeclaredTree } from './first-visit-support.js'
import { bridgePort, exactly, gnomeProxy, launchWithoutDesktop, loadFailures, nameFrontAnswer, proxyEnvironment, recordLoadFailures, startLoggingProxy, visitReporting, waitForAnswer } from './system-proxy-support.js'
import type { LoggingProxy, Running, Visit } from './system-proxy-support.js'
import { ALL_BUT_ROOT_DOT_RESOLVER, isPackageHostPage, readNetLog, SHUT, startNetLog, stopNetLog } from './root-dot-support.js'
import type { NetLogFacts } from './root-dot-support.js'

const LINUX = process.platform === 'linux'
const SETUP_TIMEOUT_MS = 300_000
/** The namespace the fixture resolver is installed for. */
const LIVE = 'fixturens'
const SUFFIXES = [LIVE]
const RESOLVER_SITE = 'fixturens-resolver.eth'
const CONTROL_TITLE = 'live root dot fixture'
const CONTROL_PAGE = { 'index.html': `<!doctype html><meta charset="utf-8"><title>${CONTROL_TITLE}</title><body>served by the resolver</body>` }
/** Every root-dot name this run asks for holds one of these, so the net log is searched for a word: one dot, two dots, and two dots with a label and a dot after them (the launch's resolver hides a name that ends in a letter, so the last dot is what lets a leak show). */
const ONE = 'liveroot-'
const TWO = 'livedots-'
const TAIL = 'livetail-'
const named = (text: string): boolean => text.includes(ONE) || text.includes(TWO) || text.includes(TAIL)
const ORDINARY_ORIGIN = 'http://ordinary.test:8080'
const ORDINARY = `${ORDINARY_ORIGIN}/`
const ORDINARY_TITLE = 'ordinary via the tunnel'
/** What a front's refusal of a tunnel comes to in Chromium. */
const REFUSED_TUNNEL = 'ERR_TUNNEL_CONNECTION_FAILED'
const MAIN_FRAME_NAMES = SUFFIXES.map((suffix) => `https://${ONE}main.${suffix}./`)
/** The same in a tab for the spellings with two dots, and with two dots and a label after them. */
const MORE_FRAME_NAMES = SUFFIXES.flatMap((suffix) => [`https://${TWO}main.${suffix}../`, `https://${TAIL}main.${suffix}..x./`])

/** A page that asks for each name in every way a page can: a picture, a script's `fetch` and WebSocket, and a hint to connect ahead; it retitles itself once its requests have ended. */
const PAGE = `<!doctype html><meta charset="utf-8"><title>asking</title>
<link rel="preconnect" href="https://${ONE}preconnect.${LIVE}."><link rel="dns-prefetch" href="//${ONE}prefetch.${LIVE}.">
${SUFFIXES.map((suffix) => `<img src="https://${ONE}image.${suffix}./a.png"><img src="https://${TWO}image.${suffix}../a.png"><img src="https://${TAIL}image.${suffix}..x./a.png">`).join('\n')}
<script>
const socketEnds = (address) => new Promise((done) => { const socket = new WebSocket(address); socket.onclose = socket.onerror = () => { done() } })
Promise.allSettled([
${SUFFIXES.map((suffix) => `  fetch('https://${ONE}fetch.${suffix}./a'), socketEnds('wss://${ONE}socket.${suffix}./'), fetch('https://${TWO}fetch.${suffix}../a'), socketEnds('wss://${TWO}socket.${suffix}../'), socketEnds('ws://${TWO}plain.${suffix}../'), fetch('https://${TAIL}fetch.${suffix}..x./a')`).join(',\n')}
]).then(() => { document.title = 'rootdot settled' })
</script>`

let scratch = ''
let rig: Rig
let pageServer: Server
let pageUrl = ''

beforeAll(async () => {
  scratch = mkdtempSync(join(tmpdir(), 'orivon-live-root-dot-'))
  const { page: root } = await rigRootsOf({ page: CONTROL_PAGE })
  const resolver = await withDeclaredTree(fixturensResolverFiles({ names: { [`control.${LIVE}`]: pageAnswer(root) } }))
  rig = await startRig({ resolver, page: CONTROL_PAGE, site: { 'index.html': '<!doctype html><meta charset="utf-8"><title>verified fixture</title><body>verified</body>' } }, {})
  pageServer = createHttpServer((request, response) => {
    if (request.url === '/favicon.ico') { response.writeHead(404).end(); return }
    response.writeHead(200, { 'content-type': 'text/html' }).end(PAGE)
  })
  await new Promise<void>((resolve) => { pageServer.listen(0, '127.0.0.1', resolve) })
  pageUrl = `http://127.0.0.1:${String((pageServer.address() as AddressInfo).port)}/`
})

afterAll(async () => {
  await new Promise<void>((resolve) => { pageServer.close(() => { resolve() }); pageServer.closeAllConnections() })
  await rig.close()
  rmSync(scratch, { recursive: true, force: true })
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** A shell with the verifier host up and the fixture resolver for `.fixturens` installed while it runs, under the resolver that hides everything a leak of the root-dot spelling would not use. */
async function launchShell (env: Record<string, string>, seed?: (dir: string) => void): Promise<Running> {
  const app = await launchWithoutDesktop(async () => await launchPhase(rig, { names: { 'fixture.eth': 'site', [RESOLVER_SITE]: 'resolver' }, owners: ownedByPublisher(RESOLVER_SITE), args: [ALL_BUT_ROOT_DOT_RESOLVER], env, ...(seed === undefined ? {} : { seed }) }))
  await recordLoadFailures(app)
  await stubNativeDialogs(app)
  expect(await installResolver(app)).toBe('installed')
  return { app, chrome: findChrome(app) }
}

/** The profile's settings with `values` added: the launch wrote its own first. */
function addSettings (dir: string, values: Record<string, unknown>): void {
  const file = join(dir, 'settings.json')
  const current = JSON.parse(readFileSync(file, 'utf8')) as { version: number, values: Record<string, unknown> }
  writeFileSync(file, JSON.stringify({ ...current, values: { ...current.values, ...values } }))
}

interface Probe {
  /** What each live session reports as the proxy for the root-dot name, and for an ordinary one. */
  readonly sessions: Record<string, string>
  readonly ordinarySessions: Record<string, string>
  /** What the shell's own requests for the root-dot name come to: the error's text, or `answered`. */
  readonly own: Record<string, string>
}

/** Asks, from main, what every session that exists makes of a root-dot name, and what the shell's own requests for it come to. */
async function probe (running: Running, rootDot: string, ordinary: string): Promise<Probe> {
  return await running.app.evaluate(async ({ net, session, webContents }, { target, plain }) => {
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

interface Facts extends Probe {
  /** The dotless names of the mapped namespace and of `.eth`, which the verifier answers. */
  readonly control: Visit
  readonly ethControl: Visit
  readonly main: Visit[]
  readonly more: Visit[]
  readonly page: Visit
  /** The net log for the names with one root dot, with two, and with two and a label after them. */
  readonly one: NetLogFacts
  readonly two: NetLogFacts
  readonly tail: NetLogFacts
  readonly controlLog: NetLogFacts
  /** What the composed script answers for a name the name front carries. */
  readonly front: string
}

/** Asks for the root-dot spelling every way the shell and a page can, with the net log recording, and reads the log. */
async function ask (running: Running, name: string): Promise<Facts> {
  const { app, chrome } = running
  const path = join(scratch, `${name}-net.json`)
  await startNetLog(app, path)
  const control = await visitReporting(app, chrome, `https://control.${LIVE}/`, CONTROL_TITLE)
  const ethControl = await visitReporting(app, chrome, 'https://fixture.eth/', 'verified fixture')
  const main: Visit[] = []
  for (const url of MAIN_FRAME_NAMES) main.push(await visitReporting(app, chrome, url, 'never shown'))
  const more: Visit[] = []
  for (const url of MORE_FRAME_NAMES) more.push(await visitReporting(app, chrome, url, 'never shown'))
  const page = await visitReporting(app, chrome, pageUrl, 'rootdot settled')
  await new Promise((resolve) => { setTimeout(resolve, 1_500) })
  const probed = await probe(running, `https://${ONE}own.${LIVE}./`, ORDINARY)
  await new Promise((resolve) => { setTimeout(resolve, 500) })
  await stopNetLog(app)
  const facts: Facts = { control, ethControl, main, more, page, ...probed, one: await readNetLog(path, ONE), two: await readNetLog(path, TWO), tail: await readNetLog(path, TAIL), controlLog: await readNetLog(path, `control.${LIVE}`), front: await nameFrontAnswer(app) }
  console.log(`[live-root-dot] ${name}: ${JSON.stringify({ ...facts, failures: await loadFailures(app) })}`)
  return facts
}

/**
 * What every launch must show whatever carries the traffic: the dotless names load, Chromium's resolver is never asked for a root-dot name,
 * no proxy list lets one go direct, and nothing the shell asks for one is answered. Every session sends each spelling to a front, so the net
 * log's tunnel lines hold the front's own `CONNECT`; what must stay empty is the computer's side, which each case reads from its proxy's or
 * its tunnel's record.
 */
function expectNothingLeft (facts: Facts): void {
  expect(facts.control.result, JSON.stringify(facts.control)).toBe('page')
  expect(facts.ethControl.result, JSON.stringify(facts.ethControl)).toBe('page')
  expect(facts.controlLog.requests, 'the net log covers the run').toBeGreaterThan(0)
  expect(facts.controlLog.proxies.length, 'the net log reading finds the proxy list a request resolved to').toBeGreaterThan(0)
  for (const [label, log] of [['one root dot', facts.one], ['two dots', facts.two], ['two dots and a label', facts.tail]] as const) {
    expect(log.requests, `the net log saw the requests for the names with ${label}`).toBeGreaterThan(0)
    expect(log.lookups, `host-resolution events for a name with ${label}`).toEqual([])
    expect(log.proxies.filter((list) => list.includes('DIRECT')), `a proxy list that lets a name with ${label} go direct`).toEqual([])
  }
  for (const visit of facts.more) expect(visit, JSON.stringify(visit)).toMatchObject({ result: 'error' })
  expect(facts.page.result, JSON.stringify(facts.page)).toBe('page')
  for (const [asked, outcome] of Object.entries(facts.own)) expect(outcome, `the shell's own request: ${asked}`).not.toBe('answered')
}

/** Whether `kind` is the session of a page an integration host runs: the resolver's own page, or a page of a package the build carries. */
const isHostPage = (kind: string): boolean => kind.includes(RESOLVER_SITE) || isPackageHostPage(kind)

/** Whether `kind` is the session of a host's page, shut as above: it answers every name the same way, `answer`. */
const shut = (kind: string, answer: string): boolean => isHostPage(kind) && answer === SHUT

/** A root-dot name in a tab is refused by the front, never served, and every session sends it to the listener that `carries` says. */
function expectRefusedByFront (facts: Facts, carries: (answer: string) => boolean): void {
  for (const visit of facts.main) expect(visit, JSON.stringify(visit)).toMatchObject({ result: 'error', error: REFUSED_TUNNEL })
  for (const [kind, answer] of Object.entries(facts.sessions)) expect(carries(answer) || shut(kind, answer), `${kind} sends it to ${answer}`).toBe(true)
}

/** Whether `answer` is the name front, or the front of a route. */
const onAFront = (answer: string, exit?: Socks5Fixture): boolean => /^PROXY 127\.0\.0\.1:\d+$/.test(answer) && answer !== `PROXY 127.0.0.1:${String(exit?.port)}`

async function startOrdinary (): Promise<Server> {
  const server = createHttpServer((_request, response) => { response.writeHead(200, { 'content-type': 'text/html' }).end(`<!doctype html><title>${ORDINARY_TITLE}</title><body>tunnel</body>`) })
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  return server
}

async function stopOrdinary (server: Server): Promise<void> {
  await new Promise<void>((resolve) => { server.close(() => { resolve() }); server.closeAllConnections() })
}

/** The host names the rig's content is read at, which a tunnel's far end maps to the rig: what a read of that content through the tunnel is addressed to. */
const contentHosts = (): string[] => Object.keys(tunnelNamesOf(rig)).map((server) => server.replace(/:\d+$/, ''))

/** A tunnel whose far end serves the ordinary site, and `reads` besides: the names of the reads the whole browser sends through it. */
async function startTunnel (ordinaryServer: Server, reads: ReturnType<typeof tunnelNamesOf> = {}): Promise<Socks5Fixture> {
  return await startSocks5Fixture({ preferAuth: true, refuseUnmapped: true, names: { ...reads, 'ordinary.test:8080': { host: '127.0.0.1', port: (ordinaryServer.address() as AddressInfo).port } } })
}

describe('no proxy at all', () => {
  let running: Running
  let facts: Facts

  beforeAll(async () => {
    running = await launchShell({})
    facts = await ask(running, 'no proxy')
  }, SETUP_TIMEOUT_MS)

  afterAll(async () => { await closeElectronApp(running.app) })

  it('no root-dot name of the namespace is looked up, in a tab, a page, or the shell\'s own request; the dotless names still load', () => {
    expectNothingLeft(facts)
  })

  it('a root-dot name in a tab is refused by the name front, never served, and every session sends it there', () => {
    expectRefusedByFront(facts, (answer) => answer === facts.front)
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
    socks = await startTunnel(ordinaryServer, tunnelNamesOf(rig))
    running = await launchShell({}, (dir) => {
      addSettings(dir, { 'network.route.proxy': `127.0.0.1:${String(socks.port)}`, 'network.tunnel.everywhere': true })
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

  it('the content of the resolver\'s site and of the control names is read through the tunnel, by the names the rig\'s content servers answer to', () => {
    const hosts = contentHosts()
    expect(hosts.length, 'the rig names the hosts its content is read at').toBeGreaterThan(0)
    expect(socks.requests.some((request) => hosts.includes(request.destination)), JSON.stringify(socks.requests.map((request) => request.destination))).toBe(true)
  })

  it('no root-dot name of the namespace reaches the tunnel, in the net log or the tunnel\'s own record', () => {
    expectNothingLeft(facts)
    expect(socks.requests.filter((request) => named(request.destination))).toEqual([])
    expect(socks.datagrams.filter(named)).toEqual([])
  })

  it('a root-dot name in a tab is refused by a front, and every session sends it to one, never to the tunnel\'s exit', () => {
    expectRefusedByFront(facts, (answer) => onAFront(answer, socks))
  })
})

describe('a website routed through a SOCKS5 tunnel of its own', () => {
  let running: Running
  let socks: Socks5Fixture
  let ordinaryServer: Server
  let facts: Facts
  let ordinary: Visit

  beforeAll(async () => {
    ordinaryServer = await startOrdinary()
    socks = await startTunnel(ordinaryServer)
    running = await launchShell({}, (dir) => {
      addSettings(dir, { 'network.route.proxy': `127.0.0.1:${String(socks.port)}` })
      writeFileSync(join(dir, 'routes.json'), JSON.stringify({ version: 1, profiles: 1, kinds: 1, origins: [ORDINARY_ORIGIN], via: { [ORDINARY_ORIGIN]: 'socks5' }, off: [], apart: [], apartProxy: [], apartDirect: [] }))
    })
    ordinary = await visitReporting(running.app, running.chrome, ORDINARY, ORDINARY_TITLE)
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

  it('no root-dot name of the namespace reaches the tunnel, from the session of any profile', () => {
    expectNothingLeft(facts)
    expect(socks.requests.filter((request) => named(request.destination))).toEqual([])
    expect(socks.datagrams.filter(named)).toEqual([])
  })

  it('a root-dot name in a tab is refused by a front, and every session sends it to one, never to the tunnel\'s exit', () => {
    expectRefusedByFront(facts, (answer) => onAFront(answer, socks))
  })
})

describe.skipIf(!LINUX)('a computer whose desktop carries a proxy that excepts the names', () => {
  let proxy: LoggingProxy
  let running: Running
  let facts: Facts

  beforeAll(async () => {
    proxy = await startLoggingProxy({ content: rig.gateway })
    proxy.serve('ordinary.test:8080', 'ordinary via the proxy')
    running = await launchShell(gnomeProxy(mkdtempSync(join(scratch, 'desktop-')), proxy.port, ['localhost', '127.0.0.0/8', '::1', '*.eth', '*.orivon', `*.${LIVE}`]).env)
    facts = await ask(running, 'desktop proxy')
  }, SETUP_TIMEOUT_MS)

  afterAll(async () => {
    await closeElectronApp(running.app)
    await proxy.close()
  })

  it('a root-dot name is sent to the name front like the dotless one, refused there and never put to the proxy, though the computer excepts its namespace', () => {
    expectNothingLeft(facts)
    expect(proxy.seen.filter(named)).toEqual([])
    expectRefusedByFront(facts, (answer) => answer === facts.front)
  })
})

describe.skipIf(!LINUX)('a computer whose environment carries a proxy', () => {
  let proxy: LoggingProxy
  let running: Running
  let facts: Facts
  let bridge = ''

  beforeAll(async () => {
    proxy = await startLoggingProxy({ content: rig.gateway })
    running = await launchShell(proxyEnvironment(proxy.url))
    bridge = `PROXY 127.0.0.1:${String(await bridgePort(running.app))}`
    await waitForAnswer(running.app, ORDINARY, exactly(bridge), 60_000)
    facts = await ask(running, 'environment proxy')
  }, SETUP_TIMEOUT_MS)

  afterAll(async () => {
    await closeElectronApp(running.app)
    await proxy.close()
  })

  it('every spelling goes to the bridge, which refuses it as the name front does, and the computer\'s proxy is never asked about one', () => {
    expect(facts.ethControl.result, JSON.stringify(facts.ethControl)).toBe('page')
    expect(facts.controlLog.requests, 'the net log covers the run').toBeGreaterThan(0)
    for (const log of [facts.one, facts.two, facts.tail]) {
      expect(log.requests).toBeGreaterThan(0)
      expect(log.lookups).toEqual([])
    }
    expect(proxy.seen.filter(named)).toEqual([])
    for (const visit of [...facts.main, ...facts.more]) expect(visit, JSON.stringify(visit)).toMatchObject({ result: 'error', error: REFUSED_TUNNEL })
    expect(facts.own['net.fetch'], 'the shell\'s own request for a root-dot name').toContain(REFUSED_TUNNEL)
    for (const [asked, outcome] of Object.entries(facts.own)) expect(outcome, `the shell's own request: ${asked}`).not.toBe('answered')
    for (const [kind, answer] of Object.entries(facts.ordinarySessions)) expect(answer, `${kind} sends an ordinary site to the bridge, or to nothing in the page of an integration host`).toBe(isHostPage(kind) ? SHUT : bridge)
  })
})
