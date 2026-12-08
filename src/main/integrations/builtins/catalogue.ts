// The catalogue this build ships: the apps of Orivon Featured, listed from memory so that a profile with no catalogue
// installed still has one. Its entries are not fetched, so there is no feed to keep. An app joins `provides` here when it
// ships an integration declaration for the code, record type, namespace or type the entry names; until then it is listed
// and matches nothing.
import type { NewBuiltIn } from '../../../integrations/registry-edit.js'
import type { CatalogueEntry, CatalogueFeed } from '../../../integrations/catalogue-feed.js'
import { ORIVON_MARK } from './marks.js'

export const FEATURED_CATALOGUE_ID = 'builtin:featured'
export const FEATURED_CATALOGUE_NAME = 'Orivon Featured'

/**
 * The apps `src/renderer/newtab/featured/featured.json` ships, by id, each with the `host` of the address that row opens it at;
 * a test keeps the two lists level. The catalogue entry and the origin the usage statistics count both take the app's name from `host`.
 */
export const FEATURED_APPS: ReadonlyArray<{ readonly id: string, readonly name: string, readonly host: string, readonly summary: string }> = [
  { id: 'explore', name: 'Explore', host: 'explore.orivonstack.eth', summary: 'Find Web3sites and see how they score.' },
  { id: 'store', name: 'Orivon Store', host: 'store.orivon.eth', summary: 'Find integrations to add to your browser.' },
  { id: 'webtorrent', name: 'WebTorrent', host: 'webtorrent.orivonstack.eth', summary: 'Download and share files over BitTorrent.' },
  { id: 'asgardex', name: 'ASGARDEX', host: 'asgardex.orivonstack.eth', summary: 'Swap assets across blockchains with THORChain.' },
  { id: 'ledgerwallet', name: 'Ledger Wallet', host: 'ledgerwallet.orivonstack.eth', summary: 'Manage the crypto kept on a Ledger device.' },
  { id: 'thelounge', name: 'The Lounge', host: 'thelounge.orivonstack.eth', summary: 'Chat on IRC from the browser.' }
]

const NOTHING = { codes: [], recordTypes: [], namespaces: [], types: [] } as const

/** The Featured apps as the entries of a catalogue, each at the name it opens at. */
export function featuredFeed (apps: typeof FEATURED_APPS = FEATURED_APPS): CatalogueFeed {
  const entries: CatalogueEntry[] = apps.map((app) => ({ address: app.host, name: app.name, summary: app.summary, provides: NOTHING }))
  return { name: FEATURED_CATALOGUE_NAME, entries }
}

export const catalogueSource = (): readonly NewBuiltIn[] => [
  { builtIn: true, id: FEATURED_CATALOGUE_ID, type: 'catalogue', key: 'catalogue', name: FEATURED_CATALOGUE_NAME, icon: ORIVON_MARK, installedAt: 0 }
]
