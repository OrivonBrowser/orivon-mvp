// How the Unstoppable Domains package declares itself: one `name-resolution` integration in the manifest of a site, as any site that resolves a namespace declares
// itself. It opens connections of its own (no node of the browser reads Polygon, Base, Sonic or Solana), and a Worker holds no grant, so it runs as a hidden page.
// Imported by the build (which writes the manifest) and by the script (which provides the code the declaration lists).
import type { NameResolutionIntegration } from '../../../contracts/index.js'
import { ENDINGS } from './endings.js'
import { SERVER_HOSTS } from './servers.js'

/** The package, as its manifest names it. */
export const UNSTOPPABLE_PACKAGE = 'orivon.unstoppable'
export const UNSTOPPABLE_VERSION = '1.0.0'
export const UNSTOPPABLE_TITLE = 'Unstoppable Domains names'
export const UNSTOPPABLE_SUMMARY = 'Turns names sold by Unstoppable Domains, such as .crypto, .x and .wallet, into the records that say where a site is.'

export const UNSTOPPABLE_DECLARATION_ID = 'unstoppable'
/** What the person reads for the resolver, on its row. */
export const UNSTOPPABLE_NAME = 'Unstoppable Domains'
export const UNSTOPPABLE_ENTRY = 'resolver.html'
export const UNSTOPPABLE_SCRIPT_PATH = '/resolver.js'
export const UNSTOPPABLE_ICON = 'icon.svg'

/** The code the script answers, and the one it reads Ethereum through. */
export const NAMES_CODE = 'NAMES_0_1'
export const ETHEREUM_CODE = 'ETH_NET_0_1_READONLY'

export const UNSTOPPABLE_DECLARATION: NameResolutionIntegration = {
  type: 'name-resolution',
  id: UNSTOPPABLE_DECLARATION_ID,
  name: UNSTOPPABLE_NAME,
  hosting: 'page',
  entry: UNSTOPPABLE_ENTRY,
  icon: UNSTOPPABLE_ICON,
  namespaces: ENDINGS.map((ending) => `.${ending}`),
  codes: [NAMES_CODE],
  uses: [
    { code: ETHEREUM_CODE, optional: true, why: 'Reads the older names that stayed on Ethereum, through your Ethereum nodes. Without one, names on Polygon, Base, Sonic and Solana still open.' }
  ],
  capabilities: { net: { https: { connect: SERVER_HOSTS.map((host) => `${host}:443`) } } }
}

/** The manifest of the site: `assets` lists every file but the entry and the manifest, as a site's does. */
export function unstoppableManifest (paths: readonly string[]): string {
  return JSON.stringify({
    orivonApiVersion: 0,
    id: UNSTOPPABLE_PACKAGE,
    name: UNSTOPPABLE_TITLE,
    version: UNSTOPPABLE_VERSION,
    entry: UNSTOPPABLE_ENTRY,
    assets: paths.filter((path) => path !== UNSTOPPABLE_ENTRY),
    capabilities: {},
    package: { summary: UNSTOPPABLE_SUMMARY },
    integrations: [UNSTOPPABLE_DECLARATION]
  }, null, 2)
}
