// A launch that carries one listed packet instead of the build's own: the fixture IPFS node of `test/apps/integrations/node-pages/ipfs-port-site.mjs`. The build's
// node holds the port its declaration names, so a spec that must put a stand-in on the node's port lists this packet, which declares a port nothing holds. The
// install grants it what its declaration lists, as it grants any packet, so the gate on the port and the verifier host's read of it stand on the grant and not on a rule.
import type { ElectronApplication } from 'playwright'
import { integrationPrincipal } from '../../src/broker/policy/principal.js'
import { originOf } from '../../src/main/preinstalled/snapshot.js'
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
