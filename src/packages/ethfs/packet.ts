// The files of the EthFS package's site, for the build to put together and pre-install (`../../main/preinstalled/README.md`): the hidden page, the page's script (bundled from its
// source into one file), the picture, and the manifest that declares the integration. Nothing here is tied to Electron: the build runs this file in a plain context.
import type { PacketContent } from '../../main/shipped-bundle/packet.js'
import { ETHFS_ENTRY, ETHFS_ICON_PATH, ETHFS_SCRIPT_PATH, ethfsManifest } from './integration/declaration.js'
import { ETHFS_ICON } from './integration/icon.js'
import { HOST_PAGE } from './integration/pages.js'

/** The page script's source, relative to the repository root. */
export const ETHFS_HOST_SOURCE = 'src/packages/ethfs/integration/protocol-host.ts'

export const packet: PacketContent = {
  pages: { [`/${ETHFS_ENTRY}`]: HOST_PAGE, [`/${ETHFS_ICON_PATH}`]: ETHFS_ICON },
  scripts: { [ETHFS_SCRIPT_PATH]: ETHFS_HOST_SOURCE },
  manifest: ethfsManifest
}
