// How the EthFS package declares itself: a `protocol` integration that serves `eth://`, and a `network-node` integration that answers `ETHFS_0_1` (files read from, and stored on, Ethereum).
// It declares them exactly as a site that offers them would, in the manifest of its packet (`../packet.ts`), and the browser reads the declarations the way it reads any other. Imported by
// the build (which writes the manifest) and by the browser (which reads the rows).
import type { NetworkNodeIntegration, PackageInfo, ProtocolIntegration } from '../../../contracts/index.js'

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

/** The picture the integration and its package are drawn with, a file of the packet. */
export const ETHFS_ICON_PATH = 'icon.svg'
/** The protocol's one script, which runs as a Worker: the path it is served at, and the declaration's `entry`. */
export const ETHFS_SCRIPT_PATH = '/protocol-host.js'
export const ETHFS_ENTRY = 'protocol-host.js'

/** The one code the integration reads Ethereum through: every read is made as the call it serves, under the person's order of Ethereum nodes. */
export const ETHEREUM_CODE = 'ETH_NET_0_1_READONLY'

/** The code the node answers: files read from the FileStore, and stored in it. */
export const ETHFS_CODE = 'ETHFS_0_1'
/** The wallet's group the node stores through: a plan of transactions the person confirms once, which the browser signs and sends from the address of the site that asked. */
export const PLAN_CODE = 'ETH_0_1_PLAN'
export const ETHFS_NODE_ID = 'ethfs'
export const ETHFS_NODE_NAME = 'EthFS'
/** The registry row of the node once it is added: the id any added integration has. */
export const ETHFS_NODE_ROW_ID = `${ETHFS_ORIGIN}#${ETHFS_NODE_ID}`
export const ETHFS_NODE_ENTRY = 'node.html'
/** The node's one script, as the path it is served at. */
export const ETHFS_NODE_SCRIPT_PATH = '/node-host.js'

export const ETHFS_DECLARATION: ProtocolIntegration = {
  type: 'protocol',
  id: ETHFS_DECLARATION_ID,
  name: ETHFS_NAME,
  hosting: 'worker',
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

/**
 * The node: `ETHFS_0_1` over the person's Ethereum nodes, which it reads through `ETH_NET_0_1_READONLY`, and over the wallet, which it asks to sign and send what it stores through the one
 * group of `ETH_0_1_PLAN`. It declares no socket kind and no capability, so it opens no connection and holds no key: a store is a plan the wallet reads, shows the person once and signs.
 */
export const ETHFS_NODE_DECLARATION: NetworkNodeIntegration = {
  type: 'network-node',
  id: ETHFS_NODE_ID,
  name: ETHFS_NODE_NAME,
  hosting: 'page',
  entry: ETHFS_NODE_ENTRY,
  codes: [ETHFS_CODE],
  uses: [
    { code: ETHEREUM_CODE, why: 'Reads the files a site asks for, and what a store must know first, from your Ethereum nodes.' },
    { code: PLAN_CODE, why: 'Asks your wallet to sign and send the transactions that store a file for a site, which you confirm once.' }
  ]
}

/** How the package is described on its card. */
export const ETHFS_PACKAGE_INFO: PackageInfo = {
  summary: 'Opens eth:// files kept on Ethereum, each byte checked against its address, and reads and stores files there for sites.',
  picture: ETHFS_ICON_PATH
}

/** The manifest of the packet: `assets` lists every file but the entry and the manifest, as a site's does. */
export function ethfsManifest (paths: readonly string[]): string {
  return JSON.stringify({
    orivonApiVersion: 0,
    id: ETHFS_PACKAGE,
    name: ETHFS_NAME,
    version: ETHFS_VERSION,
    entry: ETHFS_NODE_ENTRY,
    assets: paths.filter((path) => path !== ETHFS_NODE_ENTRY),
    capabilities: {},
    integrations: [{ ...ETHFS_DECLARATION, icon: ETHFS_ICON_PATH }, { ...ETHFS_NODE_DECLARATION, icon: ETHFS_ICON_PATH }],
    package: ETHFS_PACKAGE_INFO
  }, null, 2)
}
