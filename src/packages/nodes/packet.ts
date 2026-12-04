// The files of this package's site, as the build reads them to make the packet `orivon.nodes` (`src/main/preinstalled/`): the two hidden pages and the scripts bundled
// from their sources, the icon each node carries, and the manifest that declares the two integrations. Nothing here is tied to Electron: the build bundles this file and
// runs it in a `node:vm`, where an icon is a Vite import and there is no `require`.
import type { PacketContent } from '../../main/shipped-bundle/packet.js'
import chainlinkMark from './icons/chainlink.svg?raw'
import mempoolMark from './icons/mempool.png?inline'
import { BITCOIN_ENTRY, BITCOIN_ICON, BITCOIN_SCRIPT_PATH, PRICES_ENTRY, PRICES_ICON, PRICES_SCRIPT_PATH, nodesManifest } from './integration/declaration.js'
import { BITCOIN_PAGE, PRICES_PAGE } from './integration/pages.js'

/** The bytes of a `data:` URL that carries base64, which is how Vite inlines a PNG. */
const bytesOfDataUrl = (url: string): Uint8Array => Uint8Array.from(atob(url.slice(url.indexOf(',') + 1)), (char) => char.charCodeAt(0))

export const packet: PacketContent = {
  pages: {
    [`/${BITCOIN_ENTRY}`]: BITCOIN_PAGE,
    [`/${PRICES_ENTRY}`]: PRICES_PAGE,
    [`/${BITCOIN_ICON}`]: bytesOfDataUrl(mempoolMark),
    [`/${PRICES_ICON}`]: chainlinkMark
  },
  scripts: {
    [BITCOIN_SCRIPT_PATH]: 'src/packages/nodes/integration/bitcoin-host.ts',
    [PRICES_SCRIPT_PATH]: 'src/packages/nodes/integration/prices-host.ts'
  },
  manifest: nodesManifest
}
