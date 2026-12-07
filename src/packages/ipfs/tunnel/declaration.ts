// How the package declares its reads for a site on a tunnel: a `network-node` integration that answers the read group of `IPFS_0_1` from the public gateways, and only for a call that serves a
// tunnel (`tunnelOnly`), by its instance on that tunnel, so the gateways see the tunnel's exit and never this computer. The node on this computer has one route and cannot be reached from a tunnel
// it does not run through; a call off a tunnel is never asked of this integration, so no read of a site off a tunnel reaches a gateway. Its row follows the person's gateways row
// (`../main/node-follows-row.ts`): it answers only while that row is On, since a site's code has no page to ask on and a gateway learns which content is read even through a tunnel.
// Imported by the build (which writes the manifest) and by the page.
import type { NetworkNodeIntegration } from '../../../contracts/index.js'
import { GATEWAY_PATTERNS } from '../integration/declaration.js'
import { IPFS_ICON } from '../node/declaration.js'

export const IPFS_TUNNEL_DECLARATION_ID = 'ipfs-tunnel-reads'
export const IPFS_TUNNEL_NAME = 'IPFS gateways, for a site on a tunnel'

export const TUNNEL_ENTRY = 'tunnel-reads.html'
/** The one script of the page, as the path it is served at. */
export const TUNNEL_SCRIPT_PATH = '/tunnel-reads.js'

/** The code it answers, the read group alone: the keeps of `IPFS_0_1` are the node's, which a gateway cannot hold for a site. */
export const TUNNEL_CODE = 'IPFS_0_1'

export const IPFS_TUNNEL_DECLARATION: NetworkNodeIntegration = {
  type: 'network-node',
  id: IPFS_TUNNEL_DECLARATION_ID,
  name: IPFS_TUNNEL_NAME,
  hosting: 'page',
  entry: TUNNEL_ENTRY,
  icon: IPFS_ICON,
  codes: [TUNNEL_CODE],
  tunnelOnly: true,
  // The gateways alone, by name: no loopback, so it reaches no program on this computer and no name service, since a read names its content by its CID.
  capabilities: { net: { https: { connect: [...GATEWAY_PATTERNS] } } }
}
