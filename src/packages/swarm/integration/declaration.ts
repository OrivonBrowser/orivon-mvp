// How the Swarm package declares its node, as any network node a site offers declares itself: in the manifest of its own bundle, with the sockets and the secrets it asks for as capabilities
// the person grants at install (`secrets` seals the password of the node's keystore). Imported by the build (which writes the manifest) and by the page (which reads the ports).
import type { NetworkNodeIntegration } from '../../../contracts/index.js'

export const SWARM_PACKAGE = 'swarm'
export const SWARM_APP_ID = `orivon.${SWARM_PACKAGE}`
export const SWARM_APP_NAME = 'Swarm'
export const SWARM_VERSION = '1.0.0'

export const SWARM_NODE_ID = 'swarm-node'
export const SWARM_NODE_NAME = 'Swarm node'
export const SWARM_NODE_ENTRY = 'node.html'
/** The picture the node is drawn with, a file of the packet. */
export const SWARM_ICON = 'icon.png'
export const SWARM_NODE_SCRIPT_PATH = '/node.js'

/** The ports the node listens on, on this computer only: its API, which the package's readers use, and the one it accepts peers on. The declaration holds them fixed, so a grant can name them. */
export const SWARM_API_PORT = 1633
export const SWARM_P2P_PORT = 1634
/** The range the node's datagram sockets bind an ephemeral port in, for the replies of a public resolver. */
export const SWARM_UDP_PORTS = '49152-65535'
/** The most sockets the node holds at once: its peers (`TARGET_PEERS` of them, and the dials that balance its neighbourhood) and its API's connections. */
export const SWARM_CONCURRENT_SOCKETS = 300

/** The code the node's chain reads and its broadcasts go through. */
export const SWARM_CHAIN_CODE = 'GNOSIS_NET_0_1'

/** The codes the node provides: the declaration's `codes`. */
export const SWARM_READ_CODES = ['SWARM_0_1', 'SWARM_0_2'] as const

export const SWARM_NODE_DECLARATION: NetworkNodeIntegration = {
  type: 'network-node',
  id: SWARM_NODE_ID,
  name: SWARM_NODE_NAME,
  hosting: 'page',
  entry: SWARM_NODE_ENTRY,
  icon: SWARM_ICON,
  codes: [...SWARM_READ_CODES],
  local: true,
  background: true,
  uses: [{ code: SWARM_CHAIN_CODE, why: 'Reads Gnosis Chain for the node, and sends the purchases of storage you confirm.' }],
  capabilities: {
    net: {
      tcp: {
        connect: ['*:*', `localhost:${String(SWARM_API_PORT)}`],
        listen: { local: [`${String(SWARM_API_PORT)}-${String(SWARM_P2P_PORT)}`] }
      },
      udp: { bind: { local: [SWARM_UDP_PORTS], network: [SWARM_UDP_PORTS] }, send: ['*:*'] },
      concurrentSockets: SWARM_CONCURRENT_SOCKETS
    },
    secrets: {}
  }
}

/** The manifest of the bundle: `assets` lists every file but the entry and the manifest, as a site's does. */
export function swarmManifest (paths: readonly string[]): string {
  return JSON.stringify({
    orivonApiVersion: 0,
    id: SWARM_APP_ID,
    name: SWARM_APP_NAME,
    version: SWARM_VERSION,
    entry: SWARM_NODE_ENTRY,
    assets: paths.filter((path) => path !== SWARM_NODE_ENTRY),
    capabilities: {},
    integrations: [SWARM_NODE_DECLARATION]
  }, null, 2)
}
