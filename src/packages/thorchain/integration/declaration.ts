// How the THORChain package declares its node: one `network-node` integration in the manifest of its packet's site, with a page of its own. It is declared exactly as a site that
// offers a network node declares itself, and the browser adds it from the site's files as it adds any other. Imported by the build (which writes the manifest), by the packet and
// by its tests.
import type { NetworkNodeIntegration, PackageInfo, PaymentIntegration } from '../../../contracts/index.js'
import { THORNODE_OPERATORS } from './thornode-operators.js'

/** The site as 'Add from a site...' takes it, and the origin the integration is added from. */
export const THORCHAIN_ADDRESS = 'thorchain.orivon.eth'
export const THORCHAIN_ORIGIN = `https://${THORCHAIN_ADDRESS}`
export const THORCHAIN_VERSION = '1.1.0'
/** The package name: the `id` of the manifest, held only by the origin the build's list pairs it with. */
export const THORCHAIN_APP_ID = 'orivon.thorchain'
/** The title the package's card carries, and the line under it. */
export const THORCHAIN_APP_NAME = 'THORChain'
export const THORCHAIN_SUMMARY = 'Swaps through THORChain, with the nodes it reads quotes, vaults and deposits from.'

/** The code the node answers. */
export const THORNODE_CODE = 'THORNODE_NET_0_1'
export const THORNODE_DECLARATION_ID = 'thornode'
export const THORNODE_NAME = 'THORNode (Nine Realms, Liquify)'
/** The registry row of the node once it is added: the id any added integration has. */
export const THORNODE_ROW_ID = `${THORCHAIN_ORIGIN}#${THORNODE_DECLARATION_ID}`
export const THORNODE_ENTRY = 'thornode.html'
export const THORNODE_SCRIPT_PATH = '/thornode.js'
/** The picture the integration and its package are drawn with, a file of the packet. */
export const THORNODE_ICON = 'thorchain.png'

/** The servers, as the `host:port` the declaration names them, which is what the broker holds the node to. */
export const THORNODE_SERVERS: readonly string[] = THORNODE_OPERATORS.map(({ endpoint }) => `${new URL(endpoint).hostname}:443`)

const [NINE_REALMS, LIQUIFY] = THORNODE_SERVERS as readonly [string, string]

/** The THORChain node: THORNODE_NET_0_1 from two operators, and no server but those two. A vault is named only where both name it. */
export const THORNODE_DECLARATION: NetworkNodeIntegration = {
  type: 'network-node',
  id: THORNODE_DECLARATION_ID,
  name: THORNODE_NAME,
  hosting: 'page',
  entry: THORNODE_ENTRY,
  icon: THORNODE_ICON,
  codes: [THORNODE_CODE],
  capabilities: { net: { https: { connect: [NINE_REALMS, LIQUIFY] } } }
}

/** The code the payment declaration answers. */
export const FACILITATOR_CODE = 'FACILITATOR_0_2'
/** The codes the swap reads the chains through. */
export const ETH_READ_CODE = 'ETH_NET_0_1_READONLY'
export const BTC_READ_CODE = 'BTC_NET_0_1_READONLY'
export const SWAP_DECLARATION_ID = 'swap'
export const SWAP_NAME = 'THORChain'
export const SWAP_ENTRY = 'swap.html'
export const SWAP_SCRIPT_PATH = '/swap.js'

/** The swap itself. It reaches no network of its own: THORChain through the node beside it, the chains through the person's nodes. */
export const SWAP_DECLARATION: PaymentIntegration = {
  type: 'payment',
  id: SWAP_DECLARATION_ID,
  name: SWAP_NAME,
  hosting: 'page',
  entry: SWAP_ENTRY,
  icon: THORNODE_ICON,
  legs: ['swap:BTC>ETH', 'swap:BTC>USDC', 'swap:ETH>BTC', 'swap:USDC>BTC'],
  uses: [
    { code: THORNODE_CODE, why: 'To ask THORChain for a price, for the vaults a deposit goes to and where a deposit stands.' },
    { code: ETH_READ_CODE, why: 'To read on your Ethereum nodes whether a deposit or a payout arrived.' },
    { code: BTC_READ_CODE, why: 'To read on your Bitcoin nodes whether a deposit or a payout arrived.' }
  ]
}

/** How the package is described on its card. `builtin:thorchain`, the facilitator that swaps through THORChain, is a member of the same card. */
export const THORCHAIN_PACKAGE_INFO: PackageInfo = { summary: THORCHAIN_SUMMARY, picture: THORNODE_ICON }

/** The manifest of the packet: `assets` lists every file but the entry and the manifest, as a site's does. */
export function thorchainManifest (paths: readonly string[]): string {
  return JSON.stringify({
    orivonApiVersion: 0,
    id: THORCHAIN_APP_ID,
    name: THORCHAIN_APP_NAME,
    version: THORCHAIN_VERSION,
    entry: THORNODE_ENTRY,
    assets: paths.filter((path) => path !== THORNODE_ENTRY),
    capabilities: {},
    integrations: [THORNODE_DECLARATION, SWAP_DECLARATION],
    package: THORCHAIN_PACKAGE_INFO
  }, null, 2)
}
