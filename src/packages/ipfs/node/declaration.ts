// How the package declares the IPFS node: a `network-node` integration in the manifest of the package's bundle, declared as any site that offers a node declares
// itself, with the sockets and the secret it asks for as capabilities. Imported by the build (which writes the manifest) and by the node's page.
import type { NetworkNodeIntegration } from '../../../contracts/index.js'

/** The package's folder under `src/packages/`, and with `orivon.` in front the `id` of its manifest. */
export const IPFS_PACKAGE = 'ipfs'
export const IPFS_APP_ID = `orivon.${IPFS_PACKAGE}`
export const IPFS_PACKAGE_NAME = 'IPFS'
/** The one line the package's card and Info page say of it: the manifest's `package.summary`. */
export const IPFS_SUMMARY = 'Fetches, checks and serves content by its content id, and publishes your folders.'
/** The site the package is added from at a profile's first start: the name its files are published under, and the origin they are served as. */
export const IPFS_ADDRESS = 'ipfs.orivon.eth'
export const IPFS_VERSION = '1.0.0'
export const IPFS_NODE_DECLARATION_ID = 'ipfs-node'
export const IPFS_NODE_NAME = "Orivon's IPFS node"

export const NODE_ENTRY = 'node.html'
/** The picture the node is drawn with, a file of the packet. */
export const IPFS_ICON = 'icon.svg'
/** The page's script and the Worker script that holds its files, as the paths they are served at. */
export const NODE_SCRIPT_PATH = '/node.js'
export const STORAGE_WORKER_PATH = '/storage.js'

/**
 * The loopback port the node's API listens on, one for every computer: the page holds it (`lifecycle.ts`) and the reader declares a connect to it. A program outside the browser that holds it makes the
 * browser give the listener another and carry the package's dials there, which this code does not see (`broker/capabilities/package-ports.ts`). *Provisional*: a port another integration of this browser
 * holds leaves the node off, with its condition and the report's `apiPort` word saying so, until the page loads again.
 */
export const NODE_API_PORT = 24_451
/** The node's trustless-gateway and keeping endpoint on loopback: the page reads and keeps through it for the sites it serves, by the connect pattern below. */
export const NODE_ENDPOINT = `http://localhost:${String(NODE_API_PORT)}`
/**
 * The ports the node may be reached on from the internet: it listens on one of them (`listen.network`) and asks the person's router to forward it (`router`), or dials from one to punch a hole
 * when the router forwards none. The range is the private one, which no service is assigned; the page chooses one port once per profile (`publish-port.ts`).
 */
export const NODE_PUBLISH_PORTS = '49152-65151'
/** The sockets the node may hold open at once, its peers' connections and the connections it accepts on its API port together. */
export const NODE_SOCKETS = 300

/**
 * The code of the pinning client the package's own page sets up (`../pinning/declaration.ts` names it `PINNING_CODE`, which a test holds equal). The node's declaration uses it because the node's session draws
 * the package's page (`package.guiHost`), and the page calls with the declaration's grants: the install question names it. Only its `setup` group is any page's to hold; its other two are the browser's alone.
 */
export const NODE_USES_PINNING = 'PINNING_0_1'

export const IPFS_NODE_DECLARATION: NetworkNodeIntegration = {
  type: 'network-node',
  id: IPFS_NODE_DECLARATION_ID,
  name: IPFS_NODE_NAME,
  hosting: 'page',
  entry: NODE_ENTRY,
  icon: IPFS_ICON,
  // The codes the node's page provides: the store group of all three, and the read group while the page answers it (`provided.ts`).
  codes: ['IPFS_0_1', 'IPFS_0_2', 'IPFS_0_3'],
  local: true,
  background: true,
  uses: [{ code: NODE_USES_PINNING, why: 'Connects a pinning service you choose, from this package\'s page.' }],
  capabilities: {
    net: {
      tcp: { connect: ['*:*', `localhost:${String(NODE_API_PORT)}`], listen: { local: [String(NODE_API_PORT)], network: [NODE_PUBLISH_PORTS] }, router: [NODE_PUBLISH_PORTS] },
      concurrentSockets: NODE_SOCKETS
    },
    secrets: {}
  }
}
