// How the built-in web3:// integration declares itself. It declares itself exactly as a site that offers a protocol would, in a manifest of
// its own bundle, and the browser reads that declaration the way it reads any other: the only differences are where the files come from and
// the origin they are said to come from. Imported by the build (which writes the manifest) and by the browser (which reads the row).
import type { ProtocolIntegration } from '../../../contracts/index.js'
import { RESERVED_HOST } from '../../../integrations/reserved-origin.js'
import { ETHSTORAGE_HOST } from '../client/ethstorage/pieces.js'

/** The origin the bundle is served as: a name under the one the browser reserves for its own integrations (`src/integrations/reserved-origin.ts`). */
export const WEB3_ORIGIN = `https://web3.${RESERVED_HOST}`
export const WEB3_DECLARATION_ID = 'web3'
export const WEB3_NAME = 'web3:// on Ethereum'
/** The registry row of the built-in web3:// integration. */
export const WEB3_ROW_ID = 'builtin:web3'
export const WEB3_VERSION = '1.0.0'
export const WEB3_APP_ID = `web3.${RESERVED_HOST}`
export const WEB3_SCHEME = 'web3'

export const WEB3_ENTRY = 'index.html'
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
  net: [
    { server: ETHSTORAGE_HOST, optional: true, why: 'Reads the files a web3:// address keeps in EthStorage, from its server, each piece checked against the hash Ethereum holds.' }
  ],
  uses: [
    { code: ETHEREUM_CODE, why: 'Reads the contract a web3:// address names, and the address of a .eth name, from your Ethereum nodes.' },
    { code: NAMES_CODE, why: 'Looks up the name in a web3:// address, to find the contract that serves its website.' }
  ]
}

/** The manifest of the bundle: `assets` lists every file but the entry and the manifest, as a site's does. */
export function web3Manifest (paths: readonly string[]): string {
  return JSON.stringify({
    orivonApiVersion: 0,
    id: WEB3_APP_ID,
    name: WEB3_NAME,
    version: WEB3_VERSION,
    entry: WEB3_ENTRY,
    assets: paths.filter((path) => path !== WEB3_ENTRY),
    capabilities: {},
    integrations: [WEB3_DECLARATION]
  }, null, 2)
}
