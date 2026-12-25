// The door a spec uses to put a node of its own behind a loopback port: one listed packet whose page holds the port its declaration lists in `tcp.listen.local`, and relays each connection to a
// stand-in server the spec runs on another port. What the install grants it, what the gate does to a page that asks for its port, and what the broker does to a page that asks for it through
// `orivon.net` are all read from that one node, so a spec that holds the browser's rule for any node's port reads nothing of what the node stands for. The listing carries no
// other packet, so nothing else reads through the node, and no reader or package stands beside it; the packet and its probes are `test/apps/integrations/node-pages/README.md`. A spec of one package's own node, which needs
// the node under that package's code, hands the code and the script that answers it in (`node`), and the integration the package brings beside the node in (`companion`).
import { createServer } from 'node:net'
import type { AddressInfo, Server } from 'node:net'
import type { ElectronApplication, Page } from 'playwright'
import { integrationPrincipal } from '../../src/broker/policy/principal.js'
import type { Manifest } from '../../src/contracts/index.js'
import type { DevGrantRequest } from '../../src/main/dev/dev-grant.js'
import { originOf } from '../../src/main/integrations/install-entry-points.js'
import { asPage } from '../support/e2e-helpers.js'
import { mainOutput } from '../support/launch-electron.mjs'
import { devGrant } from '../support/web3sites-kept-support.js'
import { FIXTURE_NODE_PORT, PORT_NODE_CODE, PORT_NODE_DECLARATION, nodePortSiteFiles } from '../apps/integrations/node-pages/node-port-site.mjs'
import { seam } from './channel-support.js'
import { listFixtureSite, writeListing } from './preinstalled-support.js'
import type { Listing } from './preinstalled-support.js'

export { FIXTURE_NODE_PORT }

const ADDRESS = 'node-port-fixture.orivon.eth'

/** The principal of the fixture node's one integration. */
export const FIXTURE_NODE = integrationPrincipal(originOf({ address: ADDRESS }), PORT_NODE_DECLARATION) ?? ''

/** A loopback port nothing holds now, for a spec that declares a port it does not choose by what else it starts. */
export async function freeLoopbackPort (): Promise<number> {
  const server = createServer()
  await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve) })
  const { port } = server.address() as AddressInfo
  await new Promise<void>((resolve) => { server.close(() => { resolve() }) })
  return port
}

/** What a spec chooses of the fixture: where the node's page sends each connection, whether its page takes the port it declares, and what is offered beside it or under which code it answers. */
export interface FixtureNodeOptions {
  /** The loopback port of a server that is already listening: the page relays every connection it accepts there, and its declaration lists that one port in `tcp.connect`. */
  readonly standIn?: number
  /** False: the page declares `port` and never takes it, so nothing listens there and the node is starting. `'when-told'`: it takes the port once `takeFixturePort` tells it to, as a node that is slow to start does. */
  readonly hold?: boolean | 'when-told'
  /** True: the declaration also lists `*:*` in `tcp.connect` and says `askConnect`, so the page dials any public server and is asked at its dial about one address on this computer or a home network. */
  readonly askConnect?: boolean
  /** A second integration the packet offers beside the node (its files, and its declaration), so the two are of one origin as a package's node and reader are. Absent: the node alone. */
  readonly companion?: { readonly files: Readonly<Record<string, string>>, readonly integration: object }
  /** The code the node declares and the script its page provides it with, in place of the neutral code and a node that holds nothing; `name` is the node's name. For a spec of one package's own node. */
  readonly node?: { readonly code: string, readonly script: string, readonly name?: string }
}

/**
 * The listing a launch is given: the fixture, named `orivon.node-port-fixture`, whose page holds `port` (declared in `tcp.listen.local`), with `options.companion` beside it, and no other packet or site.
 * `standIn` is the loopback port of a server that is already listening, which the page relays each connection to and which its declaration lists in `tcp.connect`; `hold: false` declares the port
 * and never takes it, so nothing listens there.
 */
export async function listFixtureNode (port: number = FIXTURE_NODE_PORT, options: FixtureNodeOptions = {}): Promise<Listing> {
  const files = nodePortSiteFiles(port, options)
  const ids = options.companion === undefined ? [PORT_NODE_DECLARATION] : [PORT_NODE_DECLARATION, (options.companion.integration as { id: string }).id]
  const packet = await listFixtureSite(ADDRESS, ids, files, { kind: 'owner', owner: `0x${'a1'.repeat(20)}` }, 'node-port-fixture')
  return writeListing([], [packet])
}

/** What one request for a listener came to: it opened, or everything a page reads of the refusal (its code, its words and the system's word). */
export interface Attempt { readonly ok: boolean, readonly code?: string, readonly message?: string, readonly platformCode?: string }

/** Whether two refusals read the same to a page in every field it reads of one: the code, the words and the system's word. */
export function readsAlike (first: Attempt, second: Attempt): boolean {
  return !first.ok && !second.ok && first.code === second.code && first.message === second.message && first.platformCode === second.platformCode
}

/**
 * The median time, in milliseconds, of `rounds` connects that the page showing `view` makes to `host:first` and to `host:second`, one after the other and in the other order each round, each timed in
 * the page with `performance.now()` around the call (a socket that opened is closed again). A port that is held and a port that is closed are told apart by a page that can read this, unless both
 * take the time a closed port takes.
 */
export async function medianConnectTimes (view: Page, serve: (js: string) => void, scriptUrl: string, host: string, first: number, second: number, rounds: number = 12): Promise<{ readonly first: number, readonly second: number }> {
  return await asPage(view, serve, scriptUrl, async (target: string, one: number, two: number, count: number): Promise<{ first: number, second: number }> => {
    const orivon = (window as unknown as { orivon: { net: { connect: (options: { host: string, port: number }) => Promise<{ close?: () => Promise<void> }> } } }).orivon
    const take = async (port: number): Promise<number> => {
      const began = performance.now()
      try {
        const socket = await orivon.net.connect({ host: target, port })
        await socket.close?.()
      } catch {
        // A refusal is what is timed.
      }
      return performance.now() - began
    }
    const firsts: number[] = []
    const seconds: number[] = []
    for (let round = 0; round < count; round += 1) {
      if (round % 2 === 0) {
        firsts.push(await take(one))
        seconds.push(await take(two))
      } else {
        seconds.push(await take(two))
        firsts.push(await take(one))
      }
    }
    const median = (values: number[]): number => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0
    return { first: median(firsts), second: median(seconds) }
  }, host, first, second, rounds)
}

/**
 * Whether two median times are as close as two closed ports' are: within a quarter of the closed one's, and never under 5 ms. On Linux and macOS a refusal takes microseconds, far under that
 * floor, through the page's own round trip, so this cannot fail there for a held port answered at once; it has its teeth where a refusal takes about a second (Windows). The Kolmogorov-Smirnov
 * unit (`src/broker/tests/net-held-port-timing.test.ts`) is what sees a gap of microseconds, so a green run of this on Linux or macOS is no proof of the time claim.
 */
export function timesAlike (held: number, closed: number): boolean {
  return Math.abs(held - closed) <= Math.max(0.25 * closed, 5)
}

/**
 * A loopback listener on `port` that counts the connections it is made and answers nothing, for a spec that must show a refusal kept every connection from a port: a refusal that is
 * gone shows as a count above zero. It listens on the IPv6 loopback as well when this computer has one, so a name that resolves to either address is counted.
 */
export async function countingListener (port: number): Promise<{ readonly connections: () => number, readonly close: () => Promise<void> }> {
  let count = 0
  const servers: Server[] = []
  for (const host of ['127.0.0.1', '::1']) {
    const server = createServer((socket) => { count += 1; socket.destroy() })
    try {
      await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(port, host, resolve) })
      servers.push(server)
    } catch (error) {
      if (host === '127.0.0.1') throw error
    }
  }
  return { connections: () => count, close: async () => { await Promise.all(servers.map(async (server) => await new Promise<void>((resolve) => { server.close(() => { resolve() }) }))) } }
}

/**
 * What the install granted the fixture node, read from its page host: the host is started, asked whether its page holds the port its declaration lists (the grant served that
 * listener, and the page keeps it, since the node is ready only while it does) and asked to listen at the next port (no grant does; a listener that opens is closed again).
 */
export async function probeFixtureGrants (app: ElectronApplication, port: number = FIXTURE_NODE_PORT): Promise<{ readonly started: boolean, readonly listed: Attempt, readonly unlisted: Attempt }> {
  const started = await seam<{ ok: boolean }>(app, 'start', FIXTURE_NODE)
  const held = await seam<Attempt & { readonly localPort?: number }>(app, 'call', FIXTURE_NODE, 'probeHeld')
  const listed: Attempt = held.ok && held.localPort !== port ? { ok: false, code: `held ${String(held.localPort)}, not ${String(port)}` } : { ok: held.ok, ...(held.code === undefined ? {} : { code: held.code }) }
  const unlisted = await seam<Attempt>(app, 'call', FIXTURE_NODE, 'probeBind', { kind: 'listen', port: port + 1, scope: 'local' })
  return { started: started.ok, listed, unlisted }
}

/** Tells the page of a node listed with `hold: 'when-told'` to take its port, and answers whether it holds it. */
export async function takeFixturePort (app: ElectronApplication): Promise<Attempt> {
  return await seam<Attempt>(app, 'call', FIXTURE_NODE, 'takePort')
}

/** Whether a connection of the package's other integration to `port` is held for the fixture node, which has not taken it: the browser's log says so once for each start of the node. `from`: where in the log to read from. */
export const connectionWaits = (app: ElectronApplication, port: number, from: number): boolean => mainOutput(app).slice(from).includes(`a connection waits for ${FIXTURE_NODE}, which is starting, to take port ${String(port)}`)

/** Starts the host of the fixture node anew, so the time the browser gives a node to take its port counts from now, and its page waits to be told again. */
export async function restartFixtureNode (app: ElectronApplication): Promise<void> {
  await seam(app, 'sleep', FIXTURE_NODE)
  const started = await seam<{ ok: boolean, reason?: string }>(app, 'start', FIXTURE_NODE)
  if (!started.ok) throw new Error(`the fixture node's host did not start again: ${JSON.stringify(started)}`)
}

/** The id of the fixture node's row in Integrations, and the key it is listed under: what a spec switches it off and on by. */
export const FIXTURE_NODE_ROW = { id: FIXTURE_NODE.slice('integration:'.length), key: PORT_NODE_CODE } as const

/**
 * Gives the site at `origin` the `tcp.connect` grant of every port of each loopback host in `hosts` (`127.0.0.1`, `localhost`, `::1`), through the test build's grant seam. That is the widest
 * loopback reach a person can accept for a site, and the one the node's port must still be closed to.
 */
export async function grantLoopbackReach (app: ElectronApplication, origin: string, hosts: readonly string[]): Promise<void> {
  const patterns = hosts.map((host) => (host.includes(':') ? `[${host}]:*` : `${host}:*`))
  const manifest: Manifest = { orivonApiVersion: 0, id: 'app.orivon.test.loopback-reach', name: 'Loopback reach', version: '1.0.0', entry: 'index.html', assets: [], capabilities: { net: { tcp: { connect: patterns } } } }
  const request: DevGrantRequest = { origin, manifest, capability: 'tcp.connect', patterns }
  await devGrant(app, request)
}

/**
 * One `orivon.net.connect` that the page showing `view` makes to `host:port`, as a script the page itself loaded (`asPage`: `serve` stores the script and `scriptUrl` is where the page's own
 * server returns it). A socket that opened is closed again. The answer is whether it opened, or the code, the words and the system's word it was refused with.
 */
export async function connectAsPage (view: Page, serve: (js: string) => void, scriptUrl: string, host: string, port: number): Promise<Attempt> {
  return await asPage(view, serve, scriptUrl, async (target: string, at: number): Promise<{ ok: boolean, code?: string, message?: string, platformCode?: string }> => {
    const orivon = (window as unknown as { orivon: { net: { connect: (options: { host: string, port: number }) => Promise<{ close?: () => Promise<void> }> } } }).orivon
    try {
      const socket = await orivon.net.connect({ host: target, port: at })
      await socket.close?.()
      return { ok: true }
    } catch (error) {
      const { code, message, platformCode } = (error ?? {}) as { code?: unknown, message?: unknown, platformCode?: unknown }
      return { ok: false, code: typeof code === 'string' ? code : `threw ${String(error)}`, ...(typeof message === 'string' ? { message } : {}), ...(typeof platformCode === 'string' ? { platformCode } : {}) }
    }
  }, host, port)
}
