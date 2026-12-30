// How the search package declares itself: one manifest, `orivon.search`, that lists the ten engines of `./engines.ts` and describes the package as a person
// reads it on the shelf. Imported by the package's packet, which the build turns into the files of the package's site.
import { SEARCH_ENGINES } from './engines.js'

/** The package's name in a manifest: the id of its site's manifest, and the name `orivon://integrations` groups its engines under. */
export const SEARCH_APP_ID = 'orivon.search'
export const SEARCH_NAME = 'Default search'
export const SEARCH_SUMMARY = 'The search engines the address bar can use, Orivon Search among them.'
export const SEARCH_VERSION = '1.1.0'

/** The one page of the site: a site needs an entry, and nothing in it runs. */
export const SEARCH_ENTRY = 'index.html'
export const SEARCH_PAGE = '<!doctype html><meta charset="utf-8"><title>Default search</title><p>The search engines the Orivon address bar can use: each is a search integration of this site, and nothing on this page runs.</p>\n'

/** The manifest, given the paths (no leading slash) of every file of the site: `assets` lists every one but the entry and the manifest, as a site's does. */
export function searchManifest (paths: readonly string[]): string {
  return JSON.stringify({
    orivonApiVersion: 0,
    id: SEARCH_APP_ID,
    name: SEARCH_NAME,
    version: SEARCH_VERSION,
    entry: SEARCH_ENTRY,
    assets: paths.filter((path) => path !== SEARCH_ENTRY),
    capabilities: {},
    package: { summary: SEARCH_SUMMARY },
    integrations: SEARCH_ENGINES
  }, null, 2)
}
