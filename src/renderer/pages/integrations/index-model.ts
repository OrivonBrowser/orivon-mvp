// What the index of the section lists, with no DOM: one row per `INDEX` item, grouped as the registry groups them, each
// with the type's count and whether it needs the person. Pure.
import { loadSlotsOf } from '../../../protocols/resolution/load-order.js'
import { loadSources } from './model.js'
import type { Place } from './router.js'
import { restFor } from './router.js'
import type { IndexGroup, IndexItem, IntegrationRow, IntegrationType, Snapshot } from './types.js'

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
      place: item.place,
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
  return (place.view === 'health' || place.view === 'loading' || place.view === 'unpacked') && item.place.view === place.view
}

/**
 * The id of the index row `place` is under, for the keyboard to come back to it. An integration's own page is under the row of its
 * type, which `rows` (the registry's) say. Null for a place no row stands for (the index, an integration the registry no longer holds).
 */
export function rowFor (items: ReadonlyArray<IndexItem | 'separator'>, place: Place, rows: ReadonlyArray<Pick<IntegrationRow, 'id' | 'type'>> = []): string | null {
  const type = place.view === 'entry' ? rows.find((row) => row.id === place.id)?.type : undefined
  const under: Place = place.view === 'entry' ? (type === undefined ? { view: 'index' } : { view: 'type', type }) : place
  for (const item of items) if (item !== 'separator' && standsFor(item, under)) return item.id
  return null
}

export interface TypeFacts {
  readonly label: string
  readonly icon: IndexItem['icon']
}

/** What each integration type is called and drawn as, read from the registry's lines: a type's own line, and Loading's for the data-gathering rows. */
export function typeFacts (items: ReadonlyArray<IndexItem | 'separator'>): ReadonlyMap<IntegrationType, TypeFacts> {
  const facts = new Map<IntegrationType, TypeFacts>()
  for (const item of items) {
    if (item === 'separator') continue
    const type = item.place.view === 'type' ? item.place.type : item.place.view === 'loading' ? 'data-gathering' : undefined
    if (type !== undefined && !facts.has(type)) facts.set(type, { label: item.label, icon: item.icon })
  }
  return facts
}

/** What heads a type's list: its name and line, how many integrations it holds (as the index counts them; none for a type whose line has no count) and its glyph. */
export interface TypeHead {
  readonly label: string
  readonly blurb: string
  readonly count: number | null
  readonly glyph: IndexItem['icon'] | null
}

/** The head of the list of `type`, from the registry's line for it, so the number over the list is the number the index shows. */
export function typeHeadOf (items: ReadonlyArray<IndexItem | 'separator'>, info: { readonly type: IntegrationType, readonly label: string, readonly blurb: string }, snapshot: Snapshot): TypeHead {
  const line = items.find((item): item is IndexItem => item !== 'separator' && item.place.view === 'type' && item.place.type === info.type)
  return { label: info.label, blurb: info.blurb, count: line?.count?.(snapshot) ?? null, glyph: line?.icon ?? null }
}

/** What heads the Loading page: the same frame as a type's list, with the number of loaders (the places of a record type no source gathers are not loaders) and no line under the title. */
export function loadingHeadOf (items: ReadonlyArray<IndexItem | 'separator'>, snapshot: Snapshot): TypeHead {
  const line = items.find((item): item is IndexItem => item !== 'separator' && item.place.view === 'loading')
  const loaders = loadSlotsOf(loadSources(snapshot)).filter((slot) => slot.gap === undefined && slot.row.id !== 'owner')
  return { label: line?.label ?? 'Loading', blurb: '', count: loaders.length, glyph: line?.icon ?? null }
}
