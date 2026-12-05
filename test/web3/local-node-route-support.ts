// What the specs that watch the way the IPFS node leaves share. The node is the page of an installed integration: its sockets are the browser's, filed under the
// integration and carried by the route of the site that offers it (the whole browser's tunnel, unless that site has none of its own), and they are opened in the
// main process by the broker, so the operating system lists them under the main process and a tunnel's fixture sees them signed in as the integration.
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication } from 'playwright'
import { integrationPrincipal } from '../../src/broker/policy/principal.js'
import { originOf } from '../../src/main/integrations/install-entry-points.js'
import { integrationIdentityKey, integrationOf } from '../../src/main/route/integration-identity.js'
import { IPFS_ADDRESS, IPFS_NODE_DECLARATION_ID, NODE_API_PORT } from '../../src/packages/ipfs/node/declaration.js'
import { signInOf } from '../support/e2e-helpers.js'

/** A content the public network holds widely: asking for it makes the node run, and then dial. */
export const CID = 'bafybeifx7yeb55armcsxwwitkymga5xf53dxiarykms3ygqic223w5sk3m'

/** The origin the build's IPFS package is installed from, and the port its node's declaration lists. */
export const IPFS_NODE_ORIGIN = originOf({ address: IPFS_ADDRESS })
export { NODE_API_PORT }

/** The name the IPFS node signs in under at a SOCKS5 tunnel: made from its integration's principal, never the site's or the shared identity's. */
export function nodeSignIn (app: ElectronApplication): string {
  const principal = integrationPrincipal(IPFS_NODE_ORIGIN, IPFS_NODE_DECLARATION_ID)
  const parsed = principal === null ? undefined : integrationOf(principal)
  if (parsed === undefined) throw new Error('the IPFS package has no integration principal')
  return signInOf(app, integrationIdentityKey(parsed)).userId
}

/**
 * The profile of a browser whose whole traffic is on the SOCKS5 tunnel at `port`. `nodes` is "Use tunnel to run network nodes", which the node's own page does not read: the node
 * goes where its site goes. `direct` lists origins the person set to no tunnel while the whole browser is on one (`routes.json`).
 */
export function seedTunnel (userDataDir: string, port: number, options: { readonly nodes: boolean, readonly direct?: readonly string[] }): void {
  mkdirSync(userDataDir, { recursive: true })
  writeFileSync(join(userDataDir, 'settings.json'), JSON.stringify({ version: 1, values: { 'network.tunnel.everywhere': true, 'network.tunnel.nodes': options.nodes, 'network.route.kind': 'socks5', 'network.route.proxy': `127.0.0.1:${String(port)}` } }))
  if (options.direct !== undefined) seedOutsideTunnel(userDataDir, options.direct)
}

/** Sets the origins to no tunnel while the whole browser is on one (`routes.json`), leaving the settings a profile already has. */
export function seedOutsideTunnel (userDataDir: string, origins: readonly string[]): void {
  mkdirSync(userDataDir, { recursive: true })
  writeFileSync(join(userDataDir, 'routes.json'), JSON.stringify({ version: 1, profiles: 1, kinds: 1, origins: [], via: {}, off: origins, apart: [], apartProxy: [], apartDirect: [] }))
}

const LOOPBACK = /^(127\.|\[?::1\]?$|\[?::ffff:127\.)/

export interface Socket { readonly proto: string, readonly state: string, readonly local: string, readonly peer: string }

/** Every TCP and UDP socket the operating system lists for `pid` (Linux). */
export function socketsOf (pid: number): Socket[] {
  const lines = execFileSync('ss', ['-tunapH'], { encoding: 'utf8' }).split('\n').filter((line) => line.includes(`pid=${String(pid)},`))
  return lines.map((line) => {
    const parts = line.trim().split(/\s+/)
    return { proto: parts[0] ?? '', state: parts[1] ?? '', local: parts[4] ?? '', peer: parts[5] ?? '' }
  })
}

const hostOf = (address: string): string => address.slice(0, address.lastIndexOf(':'))
const isUnbound = (peer: string): boolean => peer === '*:*' || peer === '0.0.0.0:*' || peer === '[::]:*'

/** The sockets that connect to, or can be reached from, something other than this computer. */
export function leaving (sockets: readonly Socket[]): Socket[] {
  return sockets.filter((entry) => {
    // A datagram socket bound to an address that is not loopback can reach the network whether or not it is connected.
    if (entry.proto === 'udp' && !LOOPBACK.test(hostOf(entry.local))) return true
    return entry.state !== 'LISTEN' && !isUnbound(entry.peer) && !LOOPBACK.test(hostOf(entry.peer))
  })
}

/** Whether a socket of `sockets` listens on loopback at `port`: the page holds its API port from its own start. */
export function listensOn (sockets: readonly Socket[], port: number): boolean {
  return sockets.some((entry) => entry.proto === 'tcp' && entry.state === 'LISTEN' && LOOPBACK.test(hostOf(entry.local)) && entry.local.endsWith(`:${String(port)}`))
}

/** The datagram sockets of `sockets`. The node asks for none (its declaration lists no `udp` grant), so a browser that runs it holds none for it. */
export function datagrams (sockets: readonly Socket[]): Socket[] {
  return sockets.filter((entry) => entry.proto === 'udp')
}

/** The two resolvers the node's own DNS client asks over TCP, whatever the Secure DNS setting says. */
export const NODE_RESOLVERS: readonly string[] = ['1.1.1.1', '1.0.0.1']

/**
 * The connections of `sockets` to port 53 of an address not in `allowed`. The node's own resolver asks 1.1.1.1 and 1.0.0.1 over TCP for the names of its peers
 * (`NODE_RESOLVERS`); its other lookups are the broker's, answered by the browser's resolver, which holds no port-53 socket in the process that opens the node's sockets.
 */
export function dnsOutside (sockets: readonly Socket[], allowed: readonly string[] = NODE_RESOLVERS): Socket[] {
  return sockets.filter((entry) => entry.peer.endsWith(':53') && !allowed.includes(hostOf(entry.peer)))
}
