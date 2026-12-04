// How the built-in THORChain node declares itself: one `network-node` integration in the manifest of its own bundle, with a page of its own. It is declared exactly as a site that offers a
// network node declares itself, and the browser reads the declaration the way it reads any other: the only differences are where the files come from and the origin they are said to come
// from. Imported by the build (which writes the manifest) and by the browser (which reads the row).
import type { NetworkNodeIntegration } from '../../../contracts/index.js'
import { RESERVED_HOST } from '../../../integrations/reserved-origin.js'
import { THORNODE_OPERATORS } from '../../../payments/clients/thornode-operators.js'

/** The origin the bundle is served as: a name under the one the browser reserves for its own integrations (`src/integrations/reserved-origin.ts`). */
export const THORCHAIN_ORIGIN = `https://thorchain.${RESERVED_HOST}`
export const THORCHAIN_VERSION = '1.0.0'
export const THORCHAIN_APP_ID = `thorchain.${RESERVED_HOST}`
export const THORCHAIN_APP_NAME = 'THORChain node that comes with the browser'

/** The code the node answers. */
export const THORNODE_CODE = 'THORNODE_NET_0_1'
export const THORNODE_DECLARATION_ID = 'thornode'
export const THORNODE_NAME = 'THORNode (Nine Realms, Liquify)'
/** The registry row of the node. */
export const THORNODE_ROW_ID = 'builtin:thornode'
/** The code the row is listed under. */
export const THORNODE_KEY = THORNODE_CODE
export const THORNODE_ENTRY = 'thornode.html'
export const THORNODE_SCRIPT_PATH = '/thornode.js'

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
  codes: [THORNODE_CODE],
  net: [
    { server: NINE_REALMS, why: "Answers a swap's price, names the vaults and follows a deposit. Learns the pair and amount of each quote, and once you pay the destination, memo and deposit id." },
    { server: LIQUIFY, why: 'Names the vaults a second time (a deposit goes only to a vault both name) and answers when Nine Realms cannot. Learns what the first one learns of each swap.' }
  ]
}

/** The manifest of the bundle: `assets` lists every file but the entry and the manifest, as a site's does. */
export function thorchainManifest (paths: readonly string[]): string {
  return JSON.stringify({
    orivonApiVersion: 0,
    id: THORCHAIN_APP_ID,
    name: THORCHAIN_APP_NAME,
    version: THORCHAIN_VERSION,
    entry: THORNODE_ENTRY,
    assets: paths.filter((path) => path !== THORNODE_ENTRY),
    capabilities: {},
    integrations: [THORNODE_DECLARATION]
  }, null, 2)
}
