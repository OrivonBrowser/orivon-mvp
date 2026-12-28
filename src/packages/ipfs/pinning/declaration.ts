// How the package declares its pinning client: a `network-node` integration of its own in the packet, so its grants are what pinning needs and nothing else. It reaches any server on
// port 443 over https, which a website can hold too (the person chooses the pinning service, so no address can be named here), asks at use for one server on this computer or a home
// network, and keeps the token sealed with its own secret. It is not the node's page, which declares sockets of its own. Imported by the build (which writes the manifest) and by the page.
import type { NetworkNodeIntegration } from '../../../contracts/index.js'
import { IPFS_ICON } from '../node/declaration.js'

export const IPFS_PINNING_DECLARATION_ID = 'ipfs-pinning'
export const IPFS_PINNING_NAME = 'Pinning service'

/** The port the usual pinning service of this computer listens on (IPFS Cluster's pinning service API): the one address the declaration holds, because an address asked for at use is added to a list that is not empty. */
export const LOCAL_PINNING_PORT = 9097

export const PINNING_ENTRY = 'pinning.html'
/** The one script of the page, as the path it is served at. */
export const PINNING_SCRIPT_PATH = '/pinning.js'

/** The code it answers: what core asks to keep a published folder at the service the person chose, and what the package's GUI asks to set the connection up. */
export const PINNING_CODE = 'PINNING_0_1'

/**
 * The connection an earlier version kept in the browser's credential vault, as the packet's listing names it for the carry (`<vault file>#<id>`): the browser opens it, seals it for this
 * page's principal and lends it once under this same name (`carried.ts` takes it in).
 */
export const PINNING_CARRIED_SECRET = 'pinning-credentials.json#ipfs-pinning'

export const IPFS_PINNING_DECLARATION: NetworkNodeIntegration = {
  type: 'network-node',
  id: IPFS_PINNING_DECLARATION_ID,
  name: IPFS_PINNING_NAME,
  hosting: 'page',
  entry: PINNING_ENTRY,
  icon: IPFS_ICON,
  codes: [PINNING_CODE],
  capabilities: {
    // Any server the person chooses for pinning, at the https port; the port a pinning service on this computer listens on by default; and, asked at the moment of use, any other one on this computer or a home network, or at plain http.
    net: { https: { connect: ['*:443'] }, tcp: { connect: [`localhost:${String(LOCAL_PINNING_PORT)}`], askConnect: true } },
    secrets: {}
  }
}
