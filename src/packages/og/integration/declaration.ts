// How the `.og` package declares itself: one `name-resolution` integration in the manifest of a site, as any site that resolves a namespace declares itself. The browser
// reads the declaration as it reads every other, and the files come from the build instead of the network. Imported by the build (which writes the manifest) and by
// the script (which provides the code the declaration lists).
import type { NameResolutionIntegration } from '../../../contracts/index.js'

/** The package, as its manifest names it. */
export const OG_PACKAGE = 'orivon.og'
export const OG_VERSION = '1.2.0'
export const OG_TITLE = '.og names'
export const OG_SUMMARY = 'Turns .og names, from the Linagee registry, into the records that say where a site is.'

export const OG_DECLARATION_ID = 'og'
/** What the person reads for the resolver, on its row. */
export const OG_NAME = 'Linagee .og names'
export const OG_NAMESPACE = '.og'
/** The one script the Worker runs: the path it is served at, and the declaration's `entry` and the site's. */
export const OG_SCRIPT_PATH = '/host.js'
export const OG_ENTRY = 'host.js'
export const OG_ICON = 'icon.svg'

/** The code the script answers, and the one it reads Ethereum through. */
export const NAMES_CODE = 'NAMES_0_1'
export const ETHEREUM_CODE = 'ETH_NET_0_1_READONLY'

export const OG_DECLARATION: NameResolutionIntegration = {
  type: 'name-resolution',
  id: OG_DECLARATION_ID,
  name: OG_NAME,
  hosting: 'worker',
  entry: OG_ENTRY,
  icon: OG_ICON,
  namespaces: [OG_NAMESPACE],
  codes: [NAMES_CODE],
  uses: [
    { code: ETHEREUM_CODE, why: 'Reads the Linagee contracts and the history of a name from Ethereum, through your Ethereum nodes. A node that cannot prove an answer is passed over.' }
  ]
}

/** The manifest of the site: `assets` lists every file but the entry and the manifest, as a site's does. `after`: the package's other declarations, which the person's order holds below this one. */
export function ogManifest (paths: readonly string[], after: readonly NameResolutionIntegration[] = []): string {
  return JSON.stringify({
    orivonApiVersion: 0,
    id: OG_PACKAGE,
    name: OG_TITLE,
    version: OG_VERSION,
    entry: OG_ENTRY,
    assets: paths.filter((path) => path !== OG_ENTRY),
    capabilities: {},
    package: { summary: OG_SUMMARY },
    integrations: [OG_DECLARATION, ...after]
  }, null, 2)
}
