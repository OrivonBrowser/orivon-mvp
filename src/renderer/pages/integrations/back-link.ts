// The link over every place but the index that goes back: to the index, except from a package's Info page, which goes back to the list of every package when
// that is the list the person last came from. Pure.
import { ALL_PACKAGES_PATH } from './package-model.js'
import type { Place } from './router.js'
import { SECTION_PATH } from './section-path.js'

export interface BackLink {
  readonly path: string
  /** What the link says; the link is called "Back to <words>" to a screen reader. */
  readonly words: string
}

/** `lastList` is the index or the list of every package, whichever the person drew last; null when neither was drawn since the page opened. */
export function backFor (place: Place, lastList: Place | null): BackLink {
  if (place.view === 'package' && lastList?.view === 'packages') return { path: ALL_PACKAGES_PATH, words: 'All packages' }
  return { path: SECTION_PATH, words: 'Integrations' }
}

/** The places that list packages, which an Info page goes back to. */
export const isListPlace = (place: Place): boolean => place.view === 'index' || place.view === 'packages'

/** Whether the place draws its own title, so the section's heading ("Integrations", its line and "Add from a site") is left out above it. A type's list and the Loading page are headed by the frame (`views/type-frame.ts`). */
export const hasOwnTitle = (place: Place): boolean => place.view === 'packages' || place.view === 'package' || place.view === 'type' || place.view === 'entry' || place.view === 'loading'
