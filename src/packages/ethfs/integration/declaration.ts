// How the EthFS integration declares itself. It declares itself exactly as a site that offers a protocol would, in the manifest of its packet (`../packet.ts`), and the
// browser reads that declaration the way it reads any other. Imported by the build (which writes the manifest) and by the browser (which reads the row).
import type { PackageInfo, ProtocolIntegration } from '../../../contracts/index.js'

/** The package's name, the `id` of its manifest. The browser holds it for the origin of the build's list only (`../main/index.ts`). */
export const ETHFS_PACKAGE = 'orivon.ethfs'
/** The site as 'Add from a site...' takes it, and the origin its files are served as. */
export const ETHFS_ADDRESS = 'ethfs.orivon.eth'
export const ETHFS_ORIGIN = `https://${ETHFS_ADDRESS}`
export const ETHFS_DECLARATION_ID = 'eth'
export const ETHFS_NAME = 'eth:// on Ethereum'
/** The registry row of the eth:// integration once it is added: the id any added integration has. */
export const ETHFS_ROW_ID = `${ETHFS_ORIGIN}#${ETHFS_DECLARATION_ID}`
export const ETHFS_VERSION = '1.0.0'
export const ETHFS_SCHEME = 'eth'
/** The record type the integration's row loads, and whose identifier forms name what an `eth://` address serves. */
export const ETHFS_RECORD = 'ethfs'

export const ETHFS_ENTRY = 'index.html'
/** The picture the integration and its package are drawn with, a file of the packet. */
export const ETHFS_ICON_PATH = 'icon.svg'
/** The one script of the hidden page, as the path it is served at. */
export const ETHFS_SCRIPT_PATH = '/protocol-host.js'

/** The one code the integration reads Ethereum through: every read is made as the call it serves, under the person's order of Ethereum nodes. */
export const ETHEREUM_CODE = 'ETH_NET_0_1_READONLY'

export const ETHFS_DECLARATION: ProtocolIntegration = {
  type: 'protocol',
  id: ETHFS_DECLARATION_ID,
  name: ETHFS_NAME,
  hosting: 'page',
  entry: ETHFS_ENTRY,
  schemes: [ETHFS_SCHEME],
  loadingScreen: { title: 'Loading from Ethereum', detail: 'Every byte is checked against the address that names it before it is shown.' },
  // What a page it serves is judged under: the identity its mount reports, `ethfs:` and the file's pointer.
  identity: ETHFS_RECORD,
  // The row of Load sites from that opens a name whose `ethfs` record names a file: among the first sources of its kind, after the name's owner.
  loadRows: [{
    record: ETHFS_RECORD,
    place: 'early',
    mode: 'on',
    source: 'Files on Ethereum',
    note: 'checked against the address that names each byte; the Ethereum node you use sees which file you open',
    offer: 'Load from Ethereum once'
  }],
  uses: [
    { code: ETHEREUM_CODE, why: 'Reads the file an eth:// address or a name names, chunk by chunk, from your Ethereum nodes.' }
  ]
}

/** How the package is described on its card. */
export const ETHFS_PACKAGE_INFO: PackageInfo = {
  summary: 'Opens eth:// addresses and names that point to a file kept on Ethereum, each byte checked against its address.',
  picture: ETHFS_ICON_PATH
}

/** The manifest of the packet: `assets` lists every file but the entry and the manifest, as a site's does. */
export function ethfsManifest (paths: readonly string[]): string {
  return JSON.stringify({
    orivonApiVersion: 0,
    id: ETHFS_PACKAGE,
    name: ETHFS_NAME,
    version: ETHFS_VERSION,
    entry: ETHFS_ENTRY,
    assets: paths.filter((path) => path !== ETHFS_ENTRY),
    capabilities: {},
    integrations: [{ ...ETHFS_DECLARATION, icon: ETHFS_ICON_PATH }],
    package: ETHFS_PACKAGE_INFO
  }, null, 2)
}
