// What the index of the section lists, with no DOM: one row per `INDEX` item, grouped as the registry groups them, each
// with the type's count and whether it needs the person. Pure.
import type { Place } from './router.js'
import { restFor } from './router.js'
import type { IndexGroup, IndexItem, Snapshot } from './types.js'

/** The rows of the index in groups: a 'separator' in `items` ends one. */
export function indexGroups (items: ReadonlyArray<IndexItem | 'separator'>, snapshot: Snapshot): IndexGroup[] {
  const groups: IndexGroup[] = []
  let rows: IndexGroup = []
  const close = (): void => {
    if (rows.length > 0) groups.push(rows)
    rows = []
  }
  for (const item of items) {
    if (item === 'separator') { close(); continue }
    rows = [...rows, {
      id: item.id,
      label: item.label,
      rest: restFor(item.place),
      count: item.count?.(snapshot) ?? null,
      attention: item.attention?.(snapshot) === true,
      icon: item.icon
    }]
  }
  close()
  return groups
}

/** Whether `item` is the row `place` is under: a type's row stands for every place under its list. */
function standsFor (item: IndexItem, place: Place): boolean {
  if (place.view === 'type') return item.place.view === 'type' && item.place.type === place.type
  return (place.view === 'health' || place.view === 'loading') && item.place.view === place.view
}

/** The id of the index row `place` is under, for the keyboard to come back to it. Null for a place no row stands for (the index, one integration). */
export function rowFor (items: ReadonlyArray<IndexItem | 'separator'>, place: Place): string | null {
  for (const item of items) if (item !== 'separator' && standsFor(item, place)) return item.id
  return null
}
