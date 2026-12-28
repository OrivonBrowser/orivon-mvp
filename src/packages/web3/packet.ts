// The files of the web3:// package's site, for the build to put together and pre-install (`../../main/preinstalled/README.md`): the hidden page, the page's
// script and the EthStorage worker (each bundled from its source into one file), the picture, and the manifest that declares the integration. Nothing here is
// tied to Electron: the build runs this file in a plain context, so the picture is imported as data and read back as bytes.
import type { PacketContent } from '../../main/shipped-bundle/packet.js'
import { WEB3_ETHSTORAGE_WORKER_PATH, WEB3_ICON_PATH, WEB3_SCRIPT_PATH, web3Manifest } from './integration/declaration.js'
import { HOST_PAGE } from './integration/pages.js'
import icon from './icon.png?inline'

/** The page script's source and the worker's, relative to the repository root. */
export const WEB3_HOST_SOURCE = 'src/packages/web3/integration/host.ts'
export const WEB3_ETHSTORAGE_WORKER_SOURCE = 'src/packages/web3/integration/ethstorage-worker.ts'

/** The bytes of a `data:` URL the bundler made of a file. */
const bytesOf = (url: string): Uint8Array => Uint8Array.from(atob(url.slice(url.indexOf(',') + 1)), (character) => character.charCodeAt(0))

export const packet: PacketContent = {
  pages: { '/index.html': HOST_PAGE, [`/${WEB3_ICON_PATH}`]: bytesOf(icon) },
  scripts: { [WEB3_SCRIPT_PATH]: WEB3_HOST_SOURCE, [WEB3_ETHSTORAGE_WORKER_PATH]: WEB3_ETHSTORAGE_WORKER_SOURCE },
  manifest: web3Manifest
}
