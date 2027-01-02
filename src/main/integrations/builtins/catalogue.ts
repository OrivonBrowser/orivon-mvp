// The catalogue this build ships: a few of the apps the new tab features, listed from memory so that a profile with no catalogue
// installed still has one. Its entries are not fetched, so there is no feed to keep. An app joins `provides` here when it
// ships an integration declaration for the code, record type, namespace or type the entry names; until then it is listed
// and matches nothing.
import type { NewBuiltIn } from '../../../integrations/registry-edit.js'
import { FEATURED_APPS } from '../../../packages/featured-apps.js'
import type { FeaturedApp } from '../../../packages/featured-apps.js'
import type { CatalogueEntry, CatalogueFeed } from '../../../integrations/catalogue-feed.js'
import { ORIVON_MARK } from './marks.js'

export const FEATURED_CATALOGUE_ID = 'builtin:featured'
export const FEATURED_CATALOGUE_NAME = 'Orivon Featured'

const NOTHING = { codes: [], recordTypes: [], namespaces: [], types: [] } as const

/** The Featured apps as the entries of a catalogue, each at the name it opens at. */
export function featuredFeed (apps: readonly FeaturedApp[] = FEATURED_APPS): CatalogueFeed {
  const entries: CatalogueEntry[] = apps.map((app) => ({ address: app.host, name: app.name, summary: app.summary, provides: NOTHING }))
  return { name: FEATURED_CATALOGUE_NAME, entries }
}

export const catalogueSource = (): readonly NewBuiltIn[] => [
  { builtIn: true, id: FEATURED_CATALOGUE_ID, type: 'catalogue', key: 'catalogue', name: FEATURED_CATALOGUE_NAME, icon: ORIVON_MARK, installedAt: 0 }
]
