// How the Boltz node declares itself: one `network-node` integration in the manifest of the package's site, with a hidden page of its own. It is declared exactly as a site that offers a
// network node declares itself, and the browser reads the declaration the way it reads any other: the browser adds it at the first start of a profile from the files it carries, with the
// question answered as pressing Add answers it. Imported by the build (which writes the manifest) and by the browser (which lists the package).
import type { NetworkNodeIntegration } from '../../../contracts/index.js'
import { BOLTZ_ENDPOINT } from '../../../payments/clients/boltz.js'

/** The package's folder under `src/packages/`: with `orivon.` in front it is the `id` of the manifest, and it is the name the package's site is added from. */
export const BOLTZ_PACKAGE = 'boltz'
export const BOLTZ_PACKAGE_ID = `orivon.${BOLTZ_PACKAGE}`
export const BOLTZ_PACKAGE_NAME = 'Boltz'
export const BOLTZ_VERSION = '1.0.0'

/** The code the node answers. */
export const BOLTZ_CODE = 'BOLTZ_NET_0_1'
export const BOLTZ_DECLARATION_ID = 'boltz-node'
export const BOLTZ_NODE_NAME = 'Boltz (api.boltz.exchange)'
export const BOLTZ_ENTRY = 'boltz.html'
export const BOLTZ_SCRIPT_PATH = '/boltz.js'
export const BOLTZ_ICON_PATH = 'icon.svg'

/** The server, as the `host:port` the declaration names it, which is what the broker holds the node to. */
export const BOLTZ_SERVER = `${new URL(BOLTZ_ENDPOINT).hostname}:443`

/**
 * The Boltz node: BOLTZ_NET_0_1 from Boltz's public API, and no server but that one. The server is required: the first start answers the install question as pressing Add does, and an
 * optional server would be left off by it.
 */
export const BOLTZ_DECLARATION: NetworkNodeIntegration = {
  type: 'network-node',
  id: BOLTZ_DECLARATION_ID,
  name: BOLTZ_NODE_NAME,
  hosting: 'page',
  entry: BOLTZ_ENTRY,
  icon: BOLTZ_ICON_PATH,
  codes: [BOLTZ_CODE],
  net: [
    { server: BOLTZ_SERVER, why: 'Prices a Lightning payment and makes its swap. Learns the fees each quote reads and, once you pay, the invoice, the refund key and the lockup address.' }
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
    integrations: [BOLTZ_DECLARATION],
    package: { summary: 'Lightning payments from your Bitcoin, through Boltz swaps.', picture: BOLTZ_ICON_PATH }
  }, null, 2)
}
