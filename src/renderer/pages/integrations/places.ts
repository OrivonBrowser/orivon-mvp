// The places the sidebar lists, as the holding page draws them: one per SIDEBAR line, with the type's count, its dot
// and whether the page shows it now. Pure.
import type { Place } from './router.js'
import { pathFor, restFor } from './router.js'
import type { PlaceLink, SidebarItem, Snapshot } from './types.js'

/** The Extensions type has places under its list; it is current for all of them. */
function same (a: Place, b: Place): boolean {
  return a.view === 'type' && b.view === 'type' ? a.type === b.type : pathFor(a) === pathFor(b)
}

/** `current` is the place the page shows, with the first type resolved, so exactly one place is marked. */
export function placeLinks (items: ReadonlyArray<SidebarItem | 'separator'>, current: Place, snapshot: Snapshot): PlaceLink[] {
  const links: PlaceLink[] = []
  for (const item of items) {
    if (item === 'separator') continue
    links.push({
      id: item.id,
      label: item.label,
      icon: item.icon,
      rest: restFor(item.place),
      current: same(item.place, current),
      count: item.count?.(snapshot) ?? null,
      attention: item.attention?.(snapshot) === true
    })
  }
  return links
}
