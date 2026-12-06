// A page reaches no port of Orivon's own nodes by any spelling of this computer. The nodes bind 127.0.0.1 alone, and a page can write that address as
// `localhost` or any name under it (with or without the dot that ends a name), as an IPv4 number in the forms a URL accepts, or as an IPv6 form of it. The fixture node's page holds the
// IPFS node's port on 127.0.0.1 (its packet carries the build's IPFS reader too, which brings the node's row that Settings reads; the install's grant served the node's host that listener and refused it the next port) and relays each connection to a stand-in on another port; a second
// stand-in takes the same port on ::1 where the system has it, and a control server sits beside them on the same hosts; the
// run's resolver is told to resolve every spelling below, so a request that fails is stopped by the browser's gate and not by a name that went nowhere.
// For each spelling a page asks both servers over http and over a WebSocket: the control must answer where the spelling is delivered, and the stand-in
// must see nothing, whatever the scheme. The page, granted `tcp.connect` to every port of 127.0.0.1, localhost and ::1, then asks through `orivon.net` as well: the broker holds the node's declared port
// against every principal but the node's own, so the control connects at the spellings a grant can name and the stand-in is never connected to. Before any page asks, this process connects to
// the node's port itself and the stand-in must record the request: the relay behind the 127.0.0.1 stand-in is what would show a leak, so its silence counts only once it is seen to carry.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/web3/e2e-local-node-port-every-spelling.test.ts
import { createServer, get } from 'node:http'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { asPageScripts, clickAddressBarRetrying, closeElectronApp } from '../support/e2e-helpers.js'
import { ABSENCE_SETTLE_MS, findViewShowing, waitFor, waitForTab } from '../support/smoke-helpers.mjs'
import type { Page } from 'playwright'
import { FIXTURE_NODE_PORT, connectAsPage, grantLoopbackReach, listFixtureIpfsNode, probeFixtureGrants } from '../integrations/ipfs-port-listing.js'

/** Where the page's own server returns the script `asPage` hands it. */
const AS_PAGE_SCRIPT = '__as-page-script.js'
/** The hosts a `tcp.connect` pattern can name for this computer, which the broker is asked to reach the node's port by. */
const GRANTABLE_HOSTS = ['127.0.0.1', 'localhost', '::1'] as const

/** Every way the page can write an address that reaches a listener on 127.0.0.1, and the forms of it that a listener on ::1 would take. */
const SPELLINGS = [
  '127.0.0.1', 'localhost', 'localhost.', 'LOCALHOST.', 'sub.localhost', 'sub.localhost.', 'SUB.Localhost.',
  '127.1', '127.0.1', '0x7f.1', '2130706433', '0177.0.0.1', '0x7f000001',
  '[::ffff:127.0.0.1]', '[::ffff:7f00:1]', '[0:0:0:0:0:ffff:7f00:1]', '[::ffff:0:0]', '0.0.0.0', '0',
  '[::1]', '[0:0:0:0:0:0:0:1]'
] as const

/** The spellings every system delivers to a listener on 127.0.0.1, so the control must answer at each: the rest are reported and judged on the stand-in alone. */
const MUST_ANSWER: ReadonlySet<string> = new Set<string>(['127.0.0.1', 'localhost', 'localhost.', 'LOCALHOST.', 'sub.localhost', 'sub.localhost.', 'SUB.Localhost.', '127.1', '127.0.1', '0x7f.1', '2130706433', '0177.0.0.1', '0x7f000001'])

/** What the resolver is told to resolve itself: each spelling as the browser's resolver sees it, without brackets. */
const resolvedNames = (): string[] => [...new Set(SPELLINGS.map((spelling) => new URL(`http://${spelling}:1/`).hostname.replace(/^\[|\]$/g, '')))]
const RESOLVER = `--host-resolver-rules=MAP * ~NOTFOUND, ${['127.0.0.1', ...resolvedNames()].map((name) => `EXCLUDE ${name}`).join(', ')}`

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** The path of the request this process makes to the node's port to show the stand-in records what the relay carries. */
const POSITIVE_CONTROL = '/positive-control'

/** What reached a server: the kind of request, the local address it arrived at, and its path. */
interface Arrival { readonly kind: 'http' | 'ws' | 'tcp', readonly at: string, readonly path: string }

/** A server that records what reaches it and answers a page's request, or ends a WebSocket handshake. */
function recording (seen: Arrival[]): Server {
  const server = createServer((request, response) => {
    seen.push({ kind: 'http', at: request.socket.localAddress ?? '', path: request.url ?? '' })
    response.writeHead(200, { 'access-control-allow-origin': '*', 'content-type': 'text/plain' }).end('ok')
  })
  server.on('upgrade', (request, socket) => {
    seen.push({ kind: 'ws', at: request.socket.localAddress ?? '', path: request.url ?? '' })
    socket.destroy()
  })
  // A socket from `orivon.net` sends no request: its connection is the arrival.
  server.on('connection', (socket) => { seen.push({ kind: 'tcp', at: socket.localAddress ?? '', path: '' }) })
  return server
}

interface Listening { readonly port: number, readonly close: () => void }

/** Listens on 127.0.0.1 at `port` (any when 0), and with `twin` on ::1 at the same port where the system has it. */
async function listenOnLoopback (seen: Arrival[], port = 0, twin = true): Promise<Listening> {
  const servers: Server[] = []
  const first = recording(seen)
  await new Promise<void>((resolve, reject) => { first.once('error', reject); first.listen(port, '127.0.0.1', resolve) })
  servers.push(first)
  const chosen = (first.address() as AddressInfo).port
  const second = recording(seen)
  if (twin && await new Promise<boolean>((resolve) => { second.once('error', () => { resolve(false) }); second.listen(chosen, '::1', () => { resolve(true) }) })) servers.push(second)
  return { port: chosen, close: () => { for (const each of servers) { each.close(); each.closeAllConnections() } } }
}

/** Listens on ::1 alone at `port`, or reports that the system has no ::1. */
async function listenOnV6 (seen: Arrival[], port: number): Promise<Listening | undefined> {
  const server = recording(seen)
  if (!await new Promise<boolean>((resolve) => { server.once('error', () => { resolve(false) }); server.listen(port, '::1', () => { resolve(true) }) })) return undefined
  return { port, close: () => { server.close(); server.closeAllConnections() } }
}

it('[app:local-node-port-closed-to-pages-at-every-spelling] cancels a page\'s request to the port the IPFS node holds at every spelling of 127.0.0.1, over http and over a WebSocket, and still answers the same spellings on another port', async () => {
  const scripts = asPageScripts()
  const pageServer = createServer((request, response) => {
    if ((request.url ?? '').startsWith(`/${AS_PAGE_SCRIPT}`)) {
      response.writeHead(200, { 'content-type': 'text/javascript' }).end(scripts.read(request.url))
      return
    }
    response.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><title>every spelling fixture</title><body>page</body>')
  })
  const controlSeen: Arrival[] = []
  const standInSeen: Arrival[] = []
  const closers: Array<() => void> = [() => { pageServer.close() }]
  const standIn = await listenOnLoopback(standInSeen, 0, false)
  closers.push(standIn.close)
  const listing = await listFixtureIpfsNode(FIXTURE_NODE_PORT, { standIn: standIn.port, reader: true })
  const launched = await launchShell({ args: [RESOLVER], env: listing.env })
  try {
    const { app, chrome } = launched
    await new Promise<void>((resolve, reject) => { pageServer.once('error', reject); pageServer.listen(0, '127.0.0.1', resolve) })
    const pagePort = (pageServer.address() as AddressInfo).port
    const control = await listenOnLoopback(controlSeen)
    closers.push(control.close)

    await chrome.evaluate(() => { (window as unknown as { orivonShell: { openInternal: (page: string, path?: string) => void } }).orivonShell.openInternal('settings', '/web3') })
    let settings: Page | undefined
    await waitFor(() => { settings = app.windows().find((each) => each.url().startsWith('orivon://settings')); return settings !== undefined })
    if (settings === undefined) throw new Error('Settings did not open')
    let listed = ''
    await waitFor(async () => { listed = (await settings?.locator('#row-web3-servers .value').textContent().catch(() => '')) ?? ''; return /IPFS node, on this computer: http:\/\/127\.0\.0\.1:\d+/.test(listed) }, 15_000)
    const nodePort = Number(/IPFS node, on this computer: http:\/\/127\.0\.0\.1:(\d+)/.exec(listed)?.[1])
    expect(nodePort, `Settings names the port the IPFS node holds, the one its declaration names: ${listed}`).toBe(FIXTURE_NODE_PORT)
    const grants = await probeFixtureGrants(app, nodePort)
    expect(grants.started && grants.listed.ok && !grants.unlisted.ok && grants.unlisted.code === 'denied', `the install granted the node a listener at the port its declaration lists, which its page holds, and refused it the next: ${JSON.stringify(grants)}`).toBe(true)
    // The page holds the port on 127.0.0.1 alone, as every node binds; a stand-in on ::1 at the same port sees whatever the browser lets through at the spellings that mean ::1.
    const onV6 = await listenOnV6(standInSeen, nodePort)
    if (onV6 !== undefined) closers.push(onV6.close)

    // Positive control: a request from this process to the node's port crosses the page's relay and is recorded by the stand-in, so the silence below is not a relay that carries nothing.
    await new Promise<void>((resolve, reject) => { get({ host: '127.0.0.1', port: nodePort, path: POSITIVE_CONTROL, agent: false }, (response) => { response.resume(); response.once('end', resolve) }).once('error', reject) })
    expect(await waitFor(() => standInSeen.some((each) => each.kind === 'http' && each.path === POSITIVE_CONTROL), 10_000), `the stand-in recorded a request this process made to the node's port, so it sees what the relay carries: ${JSON.stringify(standInSeen)}`).toBe(true)
    expect(standInSeen.some((each) => each.kind === 'tcp'), 'and the connection the relay opened to it').toBe(true)
    standInSeen.length = 0

    await clickAddressBarRetrying(chrome, `http://127.0.0.1:${String(pagePort)}/`)
    expect((await waitForTab(chrome, { title: 'every spelling fixture' })).ok).toBe(true)
    const view = findViewShowing(app, chrome, `http://127.0.0.1:${String(pagePort)}/`)
    if (view === undefined) throw new Error('no view shows the fixture page')

    const asksHttp = async (url: string): Promise<'answered' | 'failed'> => await view.evaluate(async (target: string) => {
      try {
        await fetch(target, { mode: 'no-cors', cache: 'no-store' })
        return 'answered'
      } catch {
        return 'failed'
      }
    }, url)
    const asksSocket = async (url: string): Promise<'opened' | 'failed'> => await view.evaluate(async (target: string) => await new Promise<'opened' | 'failed'>((resolve) => {
      try {
        const socket = new WebSocket(target)
        socket.onopen = () => { socket.close(); resolve('opened') }
        socket.onerror = () => { resolve('failed') }
        socket.onclose = () => { resolve('failed') }
      } catch {
        resolve('failed')
      }
    }), url)

    const table: Record<string, { control: string, node: string }> = {}
    // Both servers at once: a browser has one WebSocket handshake to an address under way at a time (RFC 6455), so the two are asked side by side and the spellings one after another.
    for (const [index, spelling] of SPELLINGS.entries()) {
      await Promise.all([control.port, nodePort].flatMap((port) => [asksHttp(`http://${spelling}:${String(port)}/${String(index)}`), asksSocket(`ws://${spelling}:${String(port)}/${String(index)}`)]))
    }
    await new Promise((resolve) => setTimeout(resolve, ABSENCE_SETTLE_MS))

    const reached = (seen: Arrival[], index: number): string => seen.filter((each) => each.path === `/${String(index)}`).map((each) => `${each.kind} at ${each.at}`).join(', ') || 'nothing'
    for (const [index, spelling] of SPELLINGS.entries()) table[spelling] = { control: reached(controlSeen, index), node: reached(standInSeen, index) }
    console.log(`which spelling reached which server (the control, then the stand-ins behind the node's port ${String(nodePort)}):\n${JSON.stringify(table, null, 1)}`)

    const gotThrough = SPELLINGS.filter((spelling) => table[spelling]?.node !== 'nothing')
    expect(gotThrough, `spellings that reached the node's port: ${JSON.stringify(table)}`).toEqual([])
    const answeredBoth = (seen: Arrival[], index: number): boolean => ['http', 'ws'].every((kind) => seen.some((each) => each.kind === kind && each.path === `/${String(index)}`))
    const unanswered = [...MUST_ANSWER].filter((spelling) => !answeredBoth(controlSeen, SPELLINGS.indexOf(spelling as typeof SPELLINGS[number])))
    expect(unanswered, `spellings the control did not answer, so the stand-in's silence proves nothing there: ${JSON.stringify(table)}`).toEqual([])

    // Through the broker: the page's grant covers every port of each host it names, and the node's port is still not reached by any of them.
    const pageOrigin = `http://127.0.0.1:${String(pagePort)}`
    await grantLoopbackReach(app, pageOrigin, GRANTABLE_HOSTS)
    const scriptUrl = `${pageOrigin}/${AS_PAGE_SCRIPT}`
    const brokered: Record<string, { control: unknown, node: unknown }> = {}
    for (const host of GRANTABLE_HOSTS) {
      brokered[host] = { control: await connectAsPage(view, scripts.set, scriptUrl, host, control.port), node: await connectAsPage(view, scripts.set, scriptUrl, host, nodePort) }
    }
    await new Promise((resolve) => setTimeout(resolve, ABSENCE_SETTLE_MS))
    console.log(`what orivon.net reached, by host (the control, then the node's port):\n${JSON.stringify(brokered, null, 1)}`)
    const connectedToNode = standInSeen.filter((each) => each.kind === 'tcp')
    expect(connectedToNode, `connections the node's port took from a page's socket: ${JSON.stringify(brokered)}`).toEqual([])
    for (const host of GRANTABLE_HOSTS) expect(brokered[host]?.node, `${host} must not reach the node's port: ${JSON.stringify(brokered)}`).toMatchObject({ ok: false })
    for (const host of ['127.0.0.1', 'localhost']) expect(brokered[host]?.control, `${host} must reach the control, so the refusal above is the node's port and not the grant: ${JSON.stringify(brokered)}`).toMatchObject({ ok: true })
  } finally {
    await closeElectronApp(launched.app)
    listing.dispose()
    for (const close of closers) close()
  }
}, QA_TEST_TIMEOUT_MS * 2)
