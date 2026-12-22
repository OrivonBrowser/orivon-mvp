// How the Boltz package declares itself: a `network-node` integration that answers Boltz's code and a `payment` integration that swaps through it, each with a hidden page of its own, in the manifest of the
// package's site. Both are declared exactly as a site that offers them declares itself, and the browser reads the declarations the way it reads any other: it adds what the packet list names at the first start of
// a profile from the files it carries, with the question answered as pressing Add answers it. Imported by the build (which writes the manifest) and by the browser (which lists the package).
import type { NetworkNodeIntegration, PaymentIntegration } from '../../../contracts/index.js'
import { BOLTZ_ENDPOINT } from './client.js'

/** The package's folder under `src/packages/`: with `orivon.` in front it is the `id` of the manifest, and it is the name the package's site is added from. */
export const BOLTZ_PACKAGE = 'boltz'
export const BOLTZ_PACKAGE_ID = `orivon.${BOLTZ_PACKAGE}`
export const BOLTZ_PACKAGE_NAME = 'Boltz'
export const BOLTZ_VERSION = '1.1.0'

/** The code the node answers. */
export const BOLTZ_CODE = 'BOLTZ_NET_0_1'
export const BOLTZ_DECLARATION_ID = 'boltz-node'
export const BOLTZ_NODE_NAME = 'Boltz (api.boltz.exchange)'
export const BOLTZ_ENTRY = 'boltz.html'
export const BOLTZ_SCRIPT_PATH = '/boltz.js'
export const BOLTZ_ICON_PATH = 'boltz.svg'

/** The server, as the `host:port` the declaration names it, which is what the broker holds the node to. */
export const BOLTZ_SERVER = `${new URL(BOLTZ_ENDPOINT).hostname}:443`

/**
 * The Boltz node: BOLTZ_NET_0_1 from Boltz's public API, and no server but that one. The server is a required pattern: the first start answers the install question as pressing Add does, which grants the kind over it.
 */
export const BOLTZ_DECLARATION: NetworkNodeIntegration = {
  type: 'network-node',
  id: BOLTZ_DECLARATION_ID,
  name: BOLTZ_NODE_NAME,
  hosting: 'page',
  entry: BOLTZ_ENTRY,
  icon: BOLTZ_ICON_PATH,
  codes: [BOLTZ_CODE],
  capabilities: { net: { https: { connect: [BOLTZ_SERVER] } } }
}

/** The code the payment declaration answers. */
export const FACILITATOR_CODE = 'FACILITATOR_0_2'
/** The code the swap reads the chain through. */
export const BTC_READ_CODE = 'BTC_NET_0_1_READONLY'
export const SWAP_DECLARATION_ID = 'swap'
export const SWAP_NAME = 'Boltz'
export const SWAP_ENTRY = 'swap.html'
export const SWAP_SCRIPT_PATH = '/swap.js'

/** The swap itself: a Lightning invoice paid from Bitcoin. It reaches no network of its own: Boltz through the node beside it, the chain through the person's Bitcoin nodes. */
export const SWAP_DECLARATION: PaymentIntegration = {
  type: 'payment',
  id: SWAP_DECLARATION_ID,
  name: SWAP_NAME,
  hosting: 'page',
  entry: SWAP_ENTRY,
  icon: BOLTZ_ICON_PATH,
  legs: ['lightning:BTC>LN'],
  uses: [
    { code: BOLTZ_CODE, why: 'To ask Boltz for its fees, to make a swap for your invoice and to ask where it stands.' },
    { code: BTC_READ_CODE, why: 'To read on your Bitcoin nodes whether the coins are locked, claimed or ready to take back.' }
  ]
}

/** The manifest of the package's site: `assets` lists every file but the entry and the manifest, as a site's does. */
export function boltzManifest (paths: readonly string[]): string {
  return JSON.stringify({
    orivonApiVersion: 0,
    id: BOLTZ_PACKAGE_ID,
    name: BOLTZ_PACKAGE_NAME,
    version: BOLTZ_VERSION,
    entry: BOLTZ_ENTRY,
    assets: paths.filter((path) => path !== BOLTZ_ENTRY),
    capabilities: {},
    integrations: [BOLTZ_DECLARATION, SWAP_DECLARATION],
    package: { summary: 'Lightning payments from your Bitcoin, through Boltz swaps.', picture: BOLTZ_ICON_PATH }
  }, null, 2)
}
