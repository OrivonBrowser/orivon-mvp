// The catalogue this build ships: the apps of Orivon Featured, listed from memory so that a profile with no catalogue
// installed still has one. Its entries are not fetched, so there is no feed to keep. An app joins `provides` here when it
// ships an integration declaration for the code, record type, namespace or type the entry names; until then it is listed
// and matches nothing.
import type { NewBuiltIn } from '../../../integrations/registry-edit.js'
import type { CatalogueEntry, CatalogueFeed } from '../../../integrations/catalogue-feed.js'

export const FEATURED_CATALOGUE_ID = 'builtin:featured'
export const FEATURED_CATALOGUE_NAME = 'Orivon Featured'

/** The apps `src/renderer/newtab/featured/featured.json` ships, by id; a test keeps the two lists level. */
export const FEATURED_APPS: ReadonlyArray<{ readonly id: string, readonly name: string, readonly summary: string }> = [
  { id: 'explore', name: 'Explore', summary: 'Find Web3sites and see how they score.' },
  { id: 'store', name: 'Orivon Store', summary: 'Find integrations to add to your browser.' },
  { id: 'webtorrent', name: 'WebTorrent', summary: 'Download and share files over BitTorrent.' },
  { id: 'asgardex', name: 'ASGARDEX', summary: 'Swap assets across blockchains with THORChain.' },
  { id: 'ledgerwallet', name: 'Ledger Wallet', summary: 'Manage the crypto kept on a Ledger device.' },
  { id: 'thelounge', name: 'The Lounge', summary: 'Chat on IRC from the browser.' }
]

const NOTHING = { codes: [], recordTypes: [], namespaces: [], types: [] } as const

/** The Featured apps as the entries of a catalogue, each at its `.orivonstack.eth` name. */
export function featuredFeed (apps: typeof FEATURED_APPS = FEATURED_APPS): CatalogueFeed {
  const entries: CatalogueEntry[] = apps.map((app) => ({ address: `${app.id}.orivonstack.eth`, name: app.name, summary: app.summary, provides: NOTHING }))
  return { name: FEATURED_CATALOGUE_NAME, entries }
}

export const catalogueSource = (): readonly NewBuiltIn[] => [
  { builtIn: true, id: FEATURED_CATALOGUE_ID, type: 'catalogue', key: 'catalogue', name: FEATURED_CATALOGUE_NAME, installedAt: 0 }
]
