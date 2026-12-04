// How the nodes package declares its two network nodes: two `network-node` integrations in the manifest of one site, each with a page of its own. They are declared
// exactly as a site that offers a network node declares itself, and the browser adds them from the site's files as it adds any other. Imported by the build (which
// writes the manifest) and by the packet and its tests.
import type { NetworkNodeIntegration } from '../../../contracts/index.js'
import { ESPLORA_SERVERS } from './esplora/endpoints.js'

/** The site as 'Add from a site...' takes it, and the origin the integrations are added from. */
export const NODES_ADDRESS = 'nodes.orivon.eth'
export const NODES_ORIGIN = `https://${NODES_ADDRESS}`
export const NODES_VERSION = '1.0.0'
/** The package name: the `id` of the manifest, held only by the origin the build's list pairs it with. */
export const NODES_APP_ID = 'orivon.nodes'
/** The title the package's card carries, and the line under it. */
export const NODES_NAME = 'Default nodes'
export const NODES_SUMMARY = 'The nodes the browser reads Bitcoin, Chainlink prices and Gnosis Chain from.'

/** The code the Bitcoin node answers. */
export const BITCOIN_CODE = 'BTC_NET_0_1'
export const BITCOIN_DECLARATION_ID = 'bitcoin'
export const BITCOIN_NAME = 'mempool.space (Bitcoin)'
export const BITCOIN_ENTRY = 'bitcoin.html'
export const BITCOIN_SCRIPT_PATH = '/bitcoin.js'
export const BITCOIN_ICON = 'mempool.png'

/** The codes the prices node answers, and the one it reads through. */
export const ETH_PRICE_CODE = 'ETH_PRICE_0_1'
export const BTC_PRICE_CODE = 'BTC_PRICE_0_1'
export const ETHEREUM_CODE = 'ETH_NET_0_1_READONLY'
export const PRICES_DECLARATION_ID = 'prices'
export const PRICES_NAME = 'Chainlink prices'
export const PRICES_ENTRY = 'prices.html'
export const PRICES_SCRIPT_PATH = '/prices.js'
export const PRICES_ICON = 'chainlink.svg'

const [MEMPOOL_SPACE, BLOCKSTREAM_INFO] = ESPLORA_SERVERS as readonly [string, string]

/** The Bitcoin node: BTC_NET_0_1 from two public block explorers, asked in order, and no server but those two. */
export const BITCOIN_DECLARATION: NetworkNodeIntegration = {
  type: 'network-node',
  id: BITCOIN_DECLARATION_ID,
  name: BITCOIN_NAME,
  hosting: 'page',
  entry: BITCOIN_ENTRY,
  icon: BITCOIN_ICON,
  codes: [BITCOIN_CODE],
  net: [
    { server: MEMPOOL_SPACE, why: 'Answers the reads of an address, a transaction and the fees, and takes the transactions you send. It learns the addresses and transactions asked about.' },
    { server: BLOCKSTREAM_INFO, why: 'Answers a read when mempool.space cannot. It learns the addresses and transactions asked about.' }
  ]
}

/** The prices node: a dollar price from a Chainlink feed, read through the person's Ethereum node, so it opens no connection of its own. */
export const PRICES_DECLARATION: NetworkNodeIntegration = {
  type: 'network-node',
  id: PRICES_DECLARATION_ID,
  name: PRICES_NAME,
  hosting: 'page',
  entry: PRICES_ENTRY,
  icon: PRICES_ICON,
  codes: [ETH_PRICE_CODE, BTC_PRICE_CODE],
  net: [],
  uses: [
    { code: ETHEREUM_CODE, why: 'Reads the price feed of a coin from the Chainlink contract on Ethereum, through your Ethereum nodes.' }
  ]
}

/** Every declaration of the bundle, in the order the manifest lists them. */
export const NODES_DECLARATIONS: readonly NetworkNodeIntegration[] = [BITCOIN_DECLARATION, PRICES_DECLARATION]

/** The manifest of the site: `assets` lists every file but the entry and the manifest, as a site's does. */
export function nodesManifest (paths: readonly string[]): string {
  return JSON.stringify({
    orivonApiVersion: 0,
    id: NODES_APP_ID,
    name: NODES_NAME,
    version: NODES_VERSION,
    entry: BITCOIN_ENTRY,
    assets: paths.filter((path) => path !== BITCOIN_ENTRY),
    capabilities: {},
    integrations: NODES_DECLARATIONS,
    package: { summary: NODES_SUMMARY }
  }, null, 2)
}
