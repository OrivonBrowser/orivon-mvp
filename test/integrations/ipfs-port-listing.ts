// A launch that carries one listed packet instead of the build's own: the fixture IPFS node of `test/apps/integrations/node-pages/ipfs-port-site.mjs`. The build's
// node holds the port its declaration names, so a spec that must put a stand-in on the node's port lists this packet, which declares a port nothing holds. The
// install grants it what its declaration lists, as it grants any packet, so the gate on the port and the verifier host's read of it stand on the grant and not on a rule.
import type { ElectronApplication, Page } from 'playwright'
import { integrationPrincipal } from '../../src/broker/policy/principal.js'
import type { Manifest } from '../../src/contracts/index.js'
import type { DevGrantRequest } from '../../src/main/dev/dev-grant.js'
import { originOf } from '../../src/main/integrations/install-entry-points.js'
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

/** The listing a launch is given: the fixture, named `orivon.ipfs-port-fixture`, declaring `port`, and the packets `alongside` it (none: it is the only packet, and the build's own are not added), and no site. */
export async function listFixtureIpfsNode (port: number = FIXTURE_NODE_PORT, alongside: readonly Awaited<ReturnType<typeof listFixtureSite>>[] = []): Promise<Listing> {
  const packet = await listFixtureSite(ADDRESS, ['node'], ipfsPortSiteFiles(port), { kind: 'owner', owner: `0x${'a1'.repeat(20)}` }, 'ipfs-port-fixture')
  return writeListing([], [packet, ...alongside])
}

/** What one request for a listener came to: it opened, or the code it was refused with. */
export interface Attempt { readonly ok: boolean, readonly code?: string }

/**
 * What the install granted the fixture node, read from its page host: the host is started, asked to listen at the port its declaration lists (the grant serves it) and at the
 * next port (no grant does). Each listener is closed again, so a stand-in can take the port afterwards.
 */
export async function probeFixtureGrants (app: ElectronApplication, port: number = FIXTURE_NODE_PORT): Promise<{ readonly started: boolean, readonly listed: Attempt, readonly unlisted: Attempt }> {
  const started = await seam<{ ok: boolean }>(app, 'start', FIXTURE_NODE)
  const listen = async (at: number): Promise<Attempt> => await seam<Attempt>(app, 'call', FIXTURE_NODE, 'probeBind', { kind: 'listen', port: at, scope: 'local' })
  return { started: started.ok, listed: await listen(port), unlisted: await listen(port + 1) }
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
