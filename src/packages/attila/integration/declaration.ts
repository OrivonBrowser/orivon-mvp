// What the Attila package declares: the Web3 Score provider that comes with the browser, as the one `web3-score` declaration a site that offers a provider would
// make, and the manifest that carries it. A provider is data: it has no page, no host and no file to pin beyond its icon. Imported by the package's packet (the
// build) and by its door. Durable: plain data over the contracts.
import type { Web3ScoreIntegration } from '../../../contracts/index.js'

/** The package's manifest `id`: the package folder's name under the browser's own prefix. */
export const ATTILA_APP_ID = 'orivon.attila'
export const ATTILA_NAME = 'Attila'
export const ATTILA_VERSION = '1.0.0'
/** One line the package's card reads. */
export const ATTILA_SUMMARY = 'The Web3 Score provider that comes with the browser: it rates the sites, integrations and contracts you open.'
/** The one page the site has: a site needs an entry, and a provider has nothing to show on it. */
export const ATTILA_ENTRY = 'index.html'
/** The image the row and the package's card draw, a path in the site's files. */
export const ATTILA_ICON = 'icon.png'

/**
 * Where the provider publishes its judgements. A manifest names an address as an `ipfs://` CID, a bare ENS name or an `https:` URL; this one is the `https:` form of the
 * name and folder its results are under, which the browser reads at the same place as the `ipfs://` form a profile's older settings may hold (`providerBase`).
 */
const ATTILA_ADDRESS = 'https://attila.orivonstack.eth/score'

export const ATTILA_DECLARATION: Web3ScoreIntegration = {
  type: 'web3-score',
  id: 'attila',
  name: ATTILA_NAME,
  address: ATTILA_ADDRESS,
  icon: ATTILA_ICON
}

/** The manifest of the site: `assets` lists every file but the entry and the manifest, as a site's does. */
export function attilaManifest (paths: readonly string[]): string {
  return JSON.stringify({
    orivonApiVersion: 0,
    id: ATTILA_APP_ID,
    name: ATTILA_NAME,
    version: ATTILA_VERSION,
    entry: ATTILA_ENTRY,
    assets: paths.filter((path) => path !== ATTILA_ENTRY),
    capabilities: {},
    integrations: [ATTILA_DECLARATION],
    package: { summary: ATTILA_SUMMARY, picture: ATTILA_ICON }
  }, null, 2)
}
