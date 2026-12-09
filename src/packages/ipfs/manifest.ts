// The manifest of the IPFS package's bundle: its four declarations, the node's page, the reader's, the reads for a site on a tunnel and the pinning client's, and the package's own page. Imported by the build, which writes it into the packet.
import { IPFS_APP_ID, IPFS_NODE_DECLARATION, IPFS_NODE_DECLARATION_ID, IPFS_PACKAGE_NAME, IPFS_SUMMARY, IPFS_VERSION, NODE_ENTRY } from './node/declaration.js'
import { IPFS_GUI } from './gui/paths.js'
import { IPFS_DECLARATION } from './integration/declaration.js'
import { IPFS_TUNNEL_DECLARATION } from './tunnel/declaration.js'
import { IPFS_PINNING_DECLARATION } from './pinning/declaration.js'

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
    integrations: [IPFS_NODE_DECLARATION, IPFS_DECLARATION, IPFS_TUNNEL_DECLARATION, IPFS_PINNING_DECLARATION],
    package: { summary: IPFS_SUMMARY, gui: IPFS_GUI, guiHost: IPFS_NODE_DECLARATION_ID }
  }, null, 2)
}
