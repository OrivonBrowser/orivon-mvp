// How the web3:// integration declares itself. It declares itself exactly as a site that offers a protocol would, in the manifest of its packet
// (`../packet.ts`), and the browser reads that declaration the way it reads any other. Imported by the build (which writes the manifest) and by the browser (which reads the row).
import type { PackageInfo, ProtocolIntegration } from '../../../contracts/index.js'
import { ETHSTORAGE_HOST } from '../client/ethstorage/pieces.js'

/** The package's name, the `id` of its manifest. The browser holds it for the origin of the build's list only (`../main/index.ts`). */
export const WEB3_PACKAGE = 'orivon.web3'
/** The site as 'Add from a site...' takes it, and the origin its files are served as. */
export const WEB3_ADDRESS = 'web3.orivon.eth'
export const WEB3_ORIGIN = `https://${WEB3_ADDRESS}`
export const WEB3_DECLARATION_ID = 'web3'
export const WEB3_NAME = 'web3:// on Ethereum'
/** The registry row of the web3:// integration once it is added: the id any added integration has. */
export const WEB3_ROW_ID = `${WEB3_ORIGIN}#${WEB3_DECLARATION_ID}`
export const WEB3_VERSION = '1.0.0'
export const WEB3_SCHEME = 'web3'

export const WEB3_ENTRY = 'index.html'
/** The picture the integration and its package are drawn with, a file of the packet. */
export const WEB3_ICON_PATH = 'icon.png'
/** The one script of the hidden page, as the path it is served at. */
export const WEB3_SCRIPT_PATH = '/host.js'
/** The worker script the hidden page starts to hash the pieces of an EthStorage file. */
export const WEB3_ETHSTORAGE_WORKER_PATH = '/ethstorage-worker.js'

/** The one code the integration reads Ethereum through: every read is made as the call it serves, under the person's order of Ethereum nodes. */
export const ETHEREUM_CODE = 'ETH_NET_0_1_READONLY'

/** The one code the integration reads names through: the lookups only of `NAMES_0_2`, so it can change no name's records. */
export const NAMES_CODE = 'NAMES_0_2_READONLY'

export const WEB3_DECLARATION: ProtocolIntegration = {
  type: 'protocol',
  id: WEB3_DECLARATION_ID,
  name: WEB3_NAME,
  hosting: 'page',
  entry: WEB3_ENTRY,
  schemes: [WEB3_SCHEME],
  loadingScreen: { title: 'Reading this page from Ethereum', detail: 'Asking your Ethereum nodes for the contract this address names.' },
  // The row of Load sites from that opens a name whose `web3` record names a contract: after the sources of its own kind, before the web servers, as the person last ordered it.
  loadRows: [{
    record: 'web3',
    place: 'late',
    mode: 'on',
    source: 'Sites on Ethereum',
    note: 'not checked: the integration that serves web3:// addresses reads the contract, and the Ethereum node you use sees which contract you open',
    offer: 'Load from the contract once'
  }],
  net: [
    { server: ETHSTORAGE_HOST, optional: true, why: 'Reads the files a web3:// address keeps in EthStorage, from its server, each piece checked against the hash Ethereum holds.' }
  ],
  uses: [
    { code: ETHEREUM_CODE, why: 'Reads the contract a web3:// address names, and the address of a .eth name, from your Ethereum nodes.' },
    { code: NAMES_CODE, why: 'Looks up the name in a web3:// address, to find the contract that serves its website.' }
  ]
}

/** How the package is described on its card. `orivon.ethereum` keeps the light client and its load row. */
export const WEB3_PACKAGE_INFO: PackageInfo = {
  summary: 'Opens web3:// addresses: a contract that serves a website, read from your Ethereum nodes.',
  picture: WEB3_ICON_PATH
}

/** The manifest of the packet: `assets` lists every file but the entry and the manifest, as a site's does. */
export function web3Manifest (paths: readonly string[]): string {
  return JSON.stringify({
    orivonApiVersion: 0,
    id: WEB3_PACKAGE,
    name: WEB3_NAME,
    version: WEB3_VERSION,
    entry: WEB3_ENTRY,
    assets: paths.filter((path) => path !== WEB3_ENTRY),
    capabilities: {},
    integrations: [{ ...WEB3_DECLARATION, icon: WEB3_ICON_PATH }],
    package: WEB3_PACKAGE_INFO
  }, null, 2)
}
