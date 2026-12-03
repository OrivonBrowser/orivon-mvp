// The entries of "Orivon Featured", read from `featured/featured.json`. An icon is a file in `featured/`, with its
// source in that folder's README, or one of the marks the build already bundles for the built-in integrations.
import type { FeaturedEntry } from './featured-model.js'
import shipped from './featured/featured.json'

export const FEATURED: readonly FeaturedEntry[] = shipped as FeaturedEntry[]

/** The icons that are also built-in integrations' marks, by their file name in `../assets/integrations/`, so one file serves both.
 * Each URL is written out, since the bundler finds only a file a URL names. */
export const SHARED_ICONS: ReadonlyMap<string, string> = new Map([
  ['explore.svg', new URL('../assets/integrations/explore.svg', import.meta.url).href],
  ['ledger.png', new URL('../assets/integrations/ledger.png', import.meta.url).href]
])

/** The URL the build serves an entry's icon file at, or null when the entry draws a letter. The template keeps the
 * folder in the path so the bundler finds every file in it. */
export function iconUrl (icon: string | null): string | null {
  if (icon === null) return null
  return SHARED_ICONS.get(icon) ?? new URL(`./featured/${icon}`, import.meta.url).href
}
