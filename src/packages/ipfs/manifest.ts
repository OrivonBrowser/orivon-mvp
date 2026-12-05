// The manifest of the IPFS package's bundle: its two declarations, the node's page and the reader's. Imported by the build, which writes it into the packet.
import { IPFS_APP_ID, IPFS_NODE_DECLARATION, IPFS_PACKAGE_NAME, IPFS_VERSION, NODE_ENTRY } from './node/declaration.js'
import { IPFS_DECLARATION } from './integration/declaration.js'

/** The manifest of the bundle: `assets` lists every file but the entry and the manifest, as a site's does. */
export function ipfsManifest (paths: readonly string[]): string {
  return JSON.stringify({
    orivonApiVersion: 0,
    id: IPFS_APP_ID,
    name: IPFS_PACKAGE_NAME,
    version: IPFS_VERSION,
    entry: NODE_ENTRY,
    assets: paths.filter((path) => path !== NODE_ENTRY),
    capabilities: {},
    integrations: [IPFS_NODE_DECLARATION, IPFS_DECLARATION]
  }, null, 2)
}
