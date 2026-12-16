// The files of the EthFS package's site, for the build to put together and pre-install (`../../main/preinstalled/README.md`): the two hidden pages, their scripts (each bundled from its
// source into one file), the picture, and the manifest that declares the two integrations. Nothing here is tied to Electron: the build runs this file in a plain context.
import type { PacketContent } from '../../main/shipped-bundle/packet.js'
import { ETHFS_ENTRY, ETHFS_ICON_PATH, ETHFS_NODE_ENTRY, ETHFS_NODE_SCRIPT_PATH, ETHFS_SCRIPT_PATH, ethfsManifest } from './integration/declaration.js'
import { ETHFS_ICON } from './integration/icon.js'
import { HOST_PAGE, NODE_PAGE } from './integration/pages.js'

/** The page scripts' sources, relative to the repository root. */
export const ETHFS_HOST_SOURCE = 'src/packages/ethfs/integration/protocol-host.ts'
export const ETHFS_NODE_SOURCE = 'src/packages/ethfs/integration/node-host.ts'

export const packet: PacketContent = {
  pages: { [`/${ETHFS_ENTRY}`]: HOST_PAGE, [`/${ETHFS_NODE_ENTRY}`]: NODE_PAGE, [`/${ETHFS_ICON_PATH}`]: ETHFS_ICON },
  scripts: { [ETHFS_SCRIPT_PATH]: ETHFS_HOST_SOURCE, [ETHFS_NODE_SCRIPT_PATH]: ETHFS_NODE_SOURCE },
  manifest: ethfsManifest
}
