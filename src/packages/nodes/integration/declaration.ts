// How the built-in network nodes declare themselves: two `network-node` integrations in the manifest of one bundle, served as one origin, each with a page of its
// own. They are declared exactly as a site that offers a network node declares itself, and the browser reads the declarations the way it reads any other: the only
// differences are where the files come from and the origin they are said to come from. Imported by the build (which writes the manifest) and by the browser (which
// reads the rows).
import type { NetworkNodeIntegration } from '../../../contracts/index.js'
import { RESERVED_HOST } from '../../../integrations/reserved-origin.js'
import { ESPLORA_SERVERS } from './esplora/endpoints.js'

/** The origin the bundle is served as: a name under the one the browser reserves for its own integrations (`src/integrations/reserved-origin.ts`). */
export const NODES_ORIGIN = `https://nodes.${RESERVED_HOST}`
export const NODES_VERSION = '1.0.0'
export const NODES_APP_ID = `nodes.${RESERVED_HOST}`
export const NODES_NAME = 'Network nodes that come with the browser'

/** The code the Bitcoin node answers. */
export const BITCOIN_CODE = 'BTC_NET_0_1'
export const BITCOIN_DECLARATION_ID = 'bitcoin'
export const BITCOIN_NAME = 'mempool.space (Bitcoin)'
/** The registry row of the Bitcoin node. */
export const BITCOIN_ROW_ID = 'builtin:esplora'
/** The code the Bitcoin row is listed under. */
export const BITCOIN_KEY = BITCOIN_CODE
export const BITCOIN_ENTRY = 'bitcoin.html'
export const BITCOIN_SCRIPT_PATH = '/bitcoin.js'

/** The codes the prices node answers, and the one it reads through. */
export const ETH_PRICE_CODE = 'ETH_PRICE_0_1'
export const BTC_PRICE_CODE = 'BTC_PRICE_0_1'
export const ETHEREUM_CODE = 'ETH_NET_0_1_READONLY'
export const PRICES_DECLARATION_ID = 'prices'
export const PRICES_NAME = 'Chainlink prices'
/** The registry row of the prices node: one row, listed with the Ether price, which answers the Bitcoin price too. */
export const PRICES_ROW_ID = 'builtin:chainlink-prices'
/** The code the prices row is listed under. */
export const PRICES_KEY = ETH_PRICE_CODE
export const PRICES_ENTRY = 'prices.html'
export const PRICES_SCRIPT_PATH = '/prices.js'

const [MEMPOOL_SPACE, BLOCKSTREAM_INFO] = ESPLORA_SERVERS as readonly [string, string]

/** The Bitcoin node: BTC_NET_0_1 from two public block explorers, asked in order, and no server but those two. */
export const BITCOIN_DECLARATION: NetworkNodeIntegration = {
  type: 'network-node',
  id: BITCOIN_DECLARATION_ID,
  name: BITCOIN_NAME,
  hosting: 'page',
  entry: BITCOIN_ENTRY,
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
  codes: [ETH_PRICE_CODE, BTC_PRICE_CODE],
  net: [],
  uses: [
    { code: ETHEREUM_CODE, why: 'Reads the price feed of a coin from the Chainlink contract on Ethereum, through your Ethereum nodes.' }
  ]
}

/** Every declaration of the bundle, in the order the manifest lists them. */
export const NODES_DECLARATIONS: readonly NetworkNodeIntegration[] = [BITCOIN_DECLARATION, PRICES_DECLARATION]

/** The manifest of the bundle: `assets` lists every file but the entry and the manifest, as a site's does. */
export function nodesManifest (paths: readonly string[]): string {
  return JSON.stringify({
    orivonApiVersion: 0,
    id: NODES_APP_ID,
    name: NODES_NAME,
    version: NODES_VERSION,
    entry: BITCOIN_ENTRY,
    assets: paths.filter((path) => path !== BITCOIN_ENTRY),
    capabilities: {},
    integrations: NODES_DECLARATIONS
  }, null, 2)
}
