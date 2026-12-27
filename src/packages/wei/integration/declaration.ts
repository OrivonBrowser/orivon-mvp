// How the `.wei` package declares itself: one `name-resolution` integration in the manifest of a site, as any site that resolves a namespace declares itself. The browser
// reads the declaration as it reads every other, and the files come from the build instead of the network. Imported by the build (which writes the manifest) and by
// the script (which provides the code the declaration lists).
import type { NameResolutionIntegration } from '../../../contracts/index.js'

/** The package, as its manifest names it. */
export const WEI_PACKAGE = 'orivon.wei'
export const WEI_VERSION = '1.0.0'
export const WEI_TITLE = '.wei names'
export const WEI_SUMMARY = 'Turns .wei names, from the Wei Name Service, into the records that say where a site is.'

export const WEI_DECLARATION_ID = 'wei'
/** What the person reads for the resolver, on its row. */
export const WEI_NAME = 'Wei Name Service'
export const WEI_NAMESPACE = '.wei'
/** The one script the Worker runs: the path it is served at, and the declaration's `entry` and the site's. */
export const WEI_SCRIPT_PATH = '/host.js'
export const WEI_ENTRY = 'host.js'
export const WEI_ICON = 'icon.svg'

/** The code the script answers, and the one it reads Ethereum through. */
export const NAMES_CODE = 'NAMES_0_1'
export const ETHEREUM_CODE = 'ETH_NET_0_1_READONLY'

/** The web host that serves `.wei` names as web addresses. */
export const WEI_GATEWAYS = [{ host: 'wei.limo', namespace: WEI_NAMESPACE }] as const

export const WEI_DECLARATION: NameResolutionIntegration = {
  type: 'name-resolution',
  id: WEI_DECLARATION_ID,
  name: WEI_NAME,
  hosting: 'worker',
  entry: WEI_ENTRY,
  icon: WEI_ICON,
  namespaces: [WEI_NAMESPACE],
  codes: [NAMES_CODE],
  uses: [
    { code: ETHEREUM_CODE, why: 'Reads the records of a name from the Wei Name Service contract on Ethereum, through your Ethereum nodes.' }
  ],
  gateways: WEI_GATEWAYS
}

/** The manifest of the site: `assets` lists every file but the entry and the manifest, as a site's does. */
export function weiManifest (paths: readonly string[]): string {
  return JSON.stringify({
    orivonApiVersion: 0,
    id: WEI_PACKAGE,
    name: WEI_TITLE,
    version: WEI_VERSION,
    entry: WEI_ENTRY,
    assets: paths.filter((path) => path !== WEI_ENTRY),
    capabilities: {},
    package: { summary: WEI_SUMMARY },
    integrations: [WEI_DECLARATION]
  }, null, 2)
}
