// How the Uniswap package declares its payment integration: one `payment` integration in the manifest of its packet's site, with a hidden page of its own, declared as a site
// that offers a facilitator declares itself. Imported by the build (which writes the manifest), by the packet and by its tests.
import type { PackageInfo, PaymentIntegration } from '../../../contracts/index.js'

/** The site as 'Add from a site...' takes it, and the origin the integration is added from. */
export const UNISWAP_ADDRESS = 'uniswap.orivon.eth'
export const UNISWAP_ORIGIN = `https://${UNISWAP_ADDRESS}`
export const UNISWAP_VERSION = '1.0.0'
/** The package name: the `id` of the manifest, held only by the origin the build's list pairs it with. */
export const UNISWAP_APP_ID = 'orivon.uniswap'
export const UNISWAP_APP_NAME = 'Uniswap'
export const UNISWAP_SUMMARY = 'Swaps Ether and dollar tokens through the pools of Uniswap, to pay in an asset you do not hold.'

export const SWAP_DECLARATION_ID = 'swap'
export const SWAP_NAME = 'Uniswap'
/** The registry row of the integration once it is added: the id any added integration has. */
export const SWAP_ROW_ID = `${UNISWAP_ORIGIN}#${SWAP_DECLARATION_ID}`
export const SWAP_ENTRY = 'swap.html'
export const SWAP_SCRIPT_PATH = '/swap.js'
export const SWAP_ICON = 'uniswap.svg'

/** The code of the Ethereum read the page asks for, always with `proof: 'only'`: a price no node proved would choose what a swap may spend. */
export const ETHEREUM_CODE = 'ETH_NET_0_1_READONLY'

/** The routes: Ether or a token it can be paid in, into a token. Tether and wrapped Ether are no way in, and wrapped Ether is no way out. */
export const SWAP_LEGS: readonly string[] = [
  'swap:ETH>USDC', 'swap:ETH>USDT', 'swap:ETH>DAI',
  'swap:USDC>USDT', 'swap:USDC>DAI',
  'swap:DAI>USDC', 'swap:DAI>USDT'
]

export const SWAP_DECLARATION: PaymentIntegration = {
  type: 'payment',
  id: SWAP_DECLARATION_ID,
  name: SWAP_NAME,
  hosting: 'page',
  entry: SWAP_ENTRY,
  icon: SWAP_ICON,
  legs: SWAP_LEGS,
  uses: [{ code: ETHEREUM_CODE, why: 'To price a swap through the pools of Uniswap, with answers your Ethereum node can prove.' }]
}

export const UNISWAP_PACKAGE_INFO: PackageInfo = { summary: UNISWAP_SUMMARY, picture: SWAP_ICON }

/** The manifest of the packet: `assets` lists every file but the entry and the manifest, as a site's does. */
export function uniswapManifest (paths: readonly string[]): string {
  return JSON.stringify({
    orivonApiVersion: 0,
    id: UNISWAP_APP_ID,
    name: UNISWAP_APP_NAME,
    version: UNISWAP_VERSION,
    entry: SWAP_ENTRY,
    assets: paths.filter((path) => path !== SWAP_ENTRY),
    capabilities: {},
    integrations: [SWAP_DECLARATION],
    package: UNISWAP_PACKAGE_INFO
  }, null, 2)
}
