// How the Helios package declares itself: one `network-node` integration in the manifest of the site `helios.orivon.eth`, hosted as a page, that answers the Ethereum read
// codes from the light client it runs. It is declared exactly as a site that offers a network node declares itself, and the browser adds it from the site's files as it adds any
// other. Imported by the build (which writes the manifest), by the packet and by its tests.
import type { NetworkNodeIntegration } from '../../../contracts/index.js'
import { ETHEREUM_ENDPOINTS, GNOSIS_ENDPOINTS, TESTNET_ENDPOINTS } from './endpoints.js'

/** The site as 'Add from a site...' takes it, and the origin the integration is added from. */
export const HELIOS_ADDRESS = 'helios.orivon.eth'
export const HELIOS_ORIGIN = `https://${HELIOS_ADDRESS}`
export const HELIOS_VERSION = '1.0.0'
/** The package name: the `id` of the manifest, held only by the origin the build's list pairs it with. */
export const HELIOS_APP_ID = 'orivon.helios'
/** The name the person reads on the package's card and on its row. */
export const HELIOS_NAME = 'Helios'
export const HELIOS_SUMMARY = 'The light clients that read Ethereum and Gnosis Chain for the browser and check what they answer.'

/** The codes the node answers: Ethereum's, the two test networks' (`browserOnly`: only the browser's own wallet and payments ask them) and Gnosis Chain's. */
export const ETHEREUM_CODE = 'ETH_NET_0_1'
export const SEPOLIA_CODE = 'SEPOLIA_NET_0_1'
export const HOODI_CODE = 'HOODI_NET_0_1'
/** Gnosis Chain's: answered by Orivon's own build of Helios, started by the first read; the Swarm node reads its chain through it. */
export const GNOSIS_CODE = 'GNOSIS_NET_0_1'
export const HELIOS_CODES = [ETHEREUM_CODE, SEPOLIA_CODE, HOODI_CODE, GNOSIS_CODE] as const

/**
 * Where Gnosis Chain's two files are served and the packet lists them: the folder is named for the frames of the glue (`GNOSIS_FRAME` in `clock.ts`, which a unit holds equal), which is how a read of the time
 * is told to be that build's. The files are Orivon's own build of Helios, fetched into `resources/gnosis-light-client/` by `scripts/build/fetch-local-nodes.mjs` and carried by the packet as they are.
 */
export const GNOSIS_FOLDER = '/orivon-helios-gnosis'
export const GNOSIS_GLUE_PATH = `${GNOSIS_FOLDER}/index.js`
export const GNOSIS_WASM_PATH = `${GNOSIS_FOLDER}/index_bg.wasm`

/** Where Ethereum's WebAssembly is served: the file `@a16z/helios` ships, carried by the packet, which the page compiles when a first client of Ethereum or of a test network starts. */
export const ETHEREUM_WASM_PATH = '/helios_bg.wasm'

export const HELIOS_DECLARATION_ID = 'helios'
export const HELIOS_ENTRY = 'helios.html'
export const HELIOS_SCRIPT_PATH = '/helios.js'
/** The package's own page, shown at `orivon://integrations/GUI/orivon.helios`. */
export const HELIOS_GUI = 'about.html'
/** The package's mark, a file of the site that the declaration names. */
export const HELIOS_ICON = 'helios.png'
/** The script the package's own page loads. */
export const HELIOS_GUI_SCRIPT_PATH = '/gui.js'

/** The hosts of the servers Orivon ships for each chain, each once. */
const SHIPPED_HOSTS: readonly string[] = [...new Set([ETHEREUM_ENDPOINTS, ...Object.values(TESTNET_ENDPOINTS), GNOSIS_ENDPOINTS]
  .flatMap((servers) => Object.values(servers).flat())
  .flatMap((server) => typeof server === 'string' ? [new URL(server).hostname] : []))]

/**
 * Every server the node asks is an https address on port 443, whether Orivon's or the person's, and a server on this computer is named by its own pattern. Nothing else is
 * reached: the light client sends no other request, and the broker holds the page to these patterns as it holds a site. The servers Orivon ships are written out beside the wildcard,
 * which already covers them, because a system's proxy is given a name only where the grant holds that very name (`../../../broker/system-proxy/README.md`), and many proxies open nothing to a bare address.
 */
export const HELIOS_DECLARATION: NetworkNodeIntegration = {
  type: 'network-node',
  id: HELIOS_DECLARATION_ID,
  name: HELIOS_NAME,
  hosting: 'page',
  entry: HELIOS_ENTRY,
  icon: HELIOS_ICON,
  codes: [...HELIOS_CODES],
  capabilities: { net: { https: { connect: ['*:443', 'localhost:*', ...SHIPPED_HOSTS.map((host) => `${host}:443`)] }, tcp: { connect: ['localhost:*'] } } }
}

/** The manifest of the site: `assets` lists every file but the entry and the manifest, as a site's does. */
export function heliosManifest (paths: readonly string[]): string {
  return JSON.stringify({
    orivonApiVersion: 0,
    id: HELIOS_APP_ID,
    name: HELIOS_NAME,
    version: HELIOS_VERSION,
    entry: HELIOS_ENTRY,
    assets: paths.filter((path) => path !== HELIOS_ENTRY),
    capabilities: {},
    integrations: [HELIOS_DECLARATION],
    package: { summary: HELIOS_SUMMARY, gui: HELIOS_GUI }
  }, null, 2)
}
