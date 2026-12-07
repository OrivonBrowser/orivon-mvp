// A launch that carries one listed packet instead of the build's own: the fixture IPFS node of `test/apps/integrations/node-pages/ipfs-port-site.mjs`. The build's
// node holds the port its declaration names, so a spec that must put a stand-in behind the node's port lists this packet, whose page holds the port it declares and relays each
// connection to the stand-in on another port. The install grants it what its declaration lists, as it grants any packet, so the gate on the port and the verifier host's read of it
// stand on the grant and not on a rule, and the node is ready because its page holds the port, as the build's own is. The package holds its node and its reader as one packet, so a spec
// that reads through the node, or reads the node's row in Settings (which the reader brings), lists the build's own reader inside the fixture packet (`reader`): the two are of one origin.
import { createServer } from 'node:net'
import type { AddressInfo } from 'node:net'
import type { ElectronApplication, Page } from 'playwright'
import { integrationPrincipal } from '../../src/broker/policy/principal.js'
import type { Manifest } from '../../src/contracts/index.js'
import type { DevGrantRequest } from '../../src/main/dev/dev-grant.js'
import { originOf } from '../../src/main/integrations/install-entry-points.js'
import { IPFS_DECLARATION, IPFS_DECLARATION_ID, READER_ENTRY, READER_SCRIPT_PATH } from '../../src/packages/ipfs/integration/declaration.js'
import { IPFS_PACKET } from '../../src/packages/ipfs/listing.js'
import { IPFS_ICON } from '../../src/packages/ipfs/node/declaration.js'
import { builtPackets } from '../../scripts/build/bundles/preinstalled-sites-bundle.js'
import { asPage } from '../support/e2e-helpers.js'
import { devGrant } from '../support/web3sites-kept-support.js'
import { FIXTURE_NODE_PORT, ipfsPortSiteFiles } from '../apps/integrations/node-pages/ipfs-port-site.mjs'
import { seam } from './channel-support.js'
import { listFixtureSite, writeListing } from './preinstalled-support.js'
import type { Listing } from './preinstalled-support.js'

export { FIXTURE_NODE_PORT }

const ADDRESS = 'ipfs-port-fixture.orivon.eth'

/** The principal of the fixture node's one integration. */
export const FIXTURE_NODE = integrationPrincipal(originOf({ address: ADDRESS }), 'node') ?? ''

/** A loopback port nothing holds now, for a spec that declares a port it does not choose by what else it starts. */
export async function freeLoopbackPort (): Promise<number> {
  const server = createServer()
  await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve) })
  const { port } = server.address() as AddressInfo
  await new Promise<void>((resolve) => { server.close(() => { resolve() }) })
  return port
}

/** What a spec chooses of the fixture: where the node's page sends each connection, whether its page takes the port it declares, and whether the build's IPFS reader is offered beside it. */
export interface FixtureNodeOptions {
  /** The loopback port of a server that is already listening: the page relays every connection it accepts there, and its declaration lists that one port in `tcp.connect`. */
  readonly standIn?: number
  /** False: the page declares `port` and never takes it, so nothing listens there and the node is starting. */
  readonly hold?: boolean
  /** True: the fixture packet also offers the IPFS reader the build carries (its page, its script and its declaration, which reaches the node's port), so the reader and the node are of one origin, as the package's are. Absent: the node alone. */
  readonly reader?: boolean
}

/** The files of the build's IPFS reader, made once: bundling the package is the build's own work. */
let readerFilesOfBuild: Promise<Record<string, string>> | undefined

async function builtReaderFiles (): Promise<Record<string, string>> {
  const [built] = await builtPackets(process.cwd(), { packets: [{ ...IPFS_PACKET, ids: [IPFS_DECLARATION_ID] }], sites: [] })
  const text = (path: string): string => {
    const bytes = built?.files.get(path)
    if (bytes === undefined) throw new Error(`the build's IPFS packet has no ${path}`)
    return new TextDecoder().decode(bytes)
  }
  // The reader's declaration names the package's picture, so the packet that carries the declaration carries the file: an install refuses a declared icon the packet lacks.
  return { [READER_ENTRY]: text(`/${READER_ENTRY}`), [READER_SCRIPT_PATH.slice(1)]: text(READER_SCRIPT_PATH), [IPFS_ICON]: text(`/${IPFS_ICON}`) }
}

/** The reader's declaration as the package makes it, naming the node at `port` in its one loopback `tcp.connect` pattern, as the package's names the port its node holds. */
const readerDeclaration = (port: number) => ({ ...IPFS_DECLARATION, capabilities: { net: { ...IPFS_DECLARATION.capabilities?.net, tcp: { connect: [`localhost:${String(port)}`] } } } })

/** The listing a launch is given: the fixture, named `orivon.ipfs-port-fixture`, whose page holds `port` (declared in `tcp.listen.local`), with the build's IPFS reader beside it when `options.reader` says so, and no other packet or site. */
export async function listFixtureIpfsNode (port: number = FIXTURE_NODE_PORT, options: FixtureNodeOptions = {}): Promise<Listing> {
  const { reader = false, ...page } = options
  const readerFiles = reader ? await (readerFilesOfBuild ??= builtReaderFiles()) : undefined
  const files = ipfsPortSiteFiles(port, { ...page, ...(readerFiles === undefined ? {} : { reader: { files: readerFiles, integration: readerDeclaration(port) } }) })
  const packet = await listFixtureSite(ADDRESS, reader ? ['node', IPFS_DECLARATION_ID] : ['node'], files, { kind: 'owner', owner: `0x${'a1'.repeat(20)}` }, 'ipfs-port-fixture')
  return writeListing([], [packet])
}

/** What one request for a listener came to: it opened, or the code it was refused with. */
export interface Attempt { readonly ok: boolean, readonly code?: string }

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

/** The id of the fixture node's row in Integrations, and the key it is listed under: what a spec switches it off and on by. */
export const FIXTURE_NODE_ROW = { id: FIXTURE_NODE.slice('integration:'.length), key: 'IPFS_0_1' } as const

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
 * server returns it). A socket that opened is closed again. The answer is whether it opened, or the code it was refused with.
 */
export async function connectAsPage (view: Page, serve: (js: string) => void, scriptUrl: string, host: string, port: number): Promise<Attempt> {
  return await asPage(view, serve, scriptUrl, async (target: string, at: number): Promise<{ ok: boolean, code?: string }> => {
    const orivon = (window as unknown as { orivon: { net: { connect: (options: { host: string, port: number }) => Promise<{ close?: () => Promise<void> }> } } }).orivon
    try {
      const socket = await orivon.net.connect({ host: target, port: at })
      await socket.close?.()
      return { ok: true }
    } catch (error) {
      const code = (error as { code?: unknown } | null)?.code
      return { ok: false, code: typeof code === 'string' ? code : `threw ${String(error)}` }
    }
  }, host, port)
}
