// A launch that carries one listed packet instead of the build's own: the fixture IPFS node of `test/apps/integrations/node-pages/ipfs-port-site.mjs`. The build's
// node holds the port its declaration names, so a spec that must put a stand-in on the node's port lists this packet, which declares a port nothing holds.
import { ipfsPortSiteFiles } from '../apps/integrations/node-pages/ipfs-port-site.mjs'
import { listFixtureSite, writeListing } from './preinstalled-support.js'
import type { Listing } from './preinstalled-support.js'

export { FIXTURE_NODE_PORT } from '../apps/integrations/node-pages/ipfs-port-site.mjs'

/** The listing a launch is given: the fixture as the only packet, named `orivon.ipfs-port-fixture`, and no site. */
export async function listFixtureIpfsNode (): Promise<Listing> {
  const packet = await listFixtureSite('ipfs-port-fixture.orivon.eth', ['node'], ipfsPortSiteFiles(), { kind: 'owner', owner: `0x${'a1'.repeat(20)}` }, 'ipfs-port-fixture')
  return writeListing([], [packet])
}
