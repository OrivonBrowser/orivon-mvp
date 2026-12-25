// What the person made of the rows of a package's version, so the version that takes its place from another origin keeps it: each row's place among the others,
// whether it is on, whether it is the default and whether private windows may use it. Rows are matched by declaration and key; a row the old version lacked
// is left as it was added. Pure.
import { commit, placeList } from './registry-commit.js'
import { ONE_LIST_TYPES, entriesOf, entriesOfType, groupOf, statesOf } from './registry-model.js'
import type { IntegrationEntry } from './registry-model.js'

/** A row of the version held, with the ids of the rows that stood before it. */
export interface RowPlace {
  readonly row: IntegrationEntry
  readonly after: readonly string[]
}

const listOf = (entries: readonly IntegrationEntry[], row: Pick<IntegrationEntry, 'type' | 'key'>): IntegrationEntry[] =>
  ONE_LIST_TYPES.has(row.type) ? entriesOfType(entries, row.type) : entriesOf(entries, row.type, row.key)

/** The places of the rows `origin` holds, in the order each stands. */
export function placesOf (entries: readonly IntegrationEntry[], origin: string): RowPlace[] {
  return entries.filter((row) => !row.builtIn && row.origin === origin && row.widget === undefined)
    .sort((a, b) => a.order - b.order)
    .map((row) => {
      const list = listOf(entries, row)
      return { row, after: list.slice(0, list.findIndex((other) => other.id === row.id && other.key === row.key)).map((other) => other.id) }
    })
}

/** `entries`, where the rows of `to` were just added, with each put where the row of `from` it follows was, as that one was. */
export function takePlaces (entries: readonly IntegrationEntry[], places: readonly RowPlace[], from: string, to: string): readonly IntegrationEntry[] {
  const moved = (id: string): string => id.startsWith(`${from}#`) ? `${to}#${id.slice(from.length + 1)}` : id
  return places.reduce<readonly IntegrationEntry[]>((current, { row: old, after }) => {
    const row = current.find((each) => each.id === moved(old.id) && each.key === old.key && each.type === old.type)
    if (row === undefined) return current
    const kept: IntegrationEntry = {
      ...row,
      state: statesOf(row.type, row.key).includes(old.state) ? old.state : row.state,
      ...(old.isDefault === true ? { isDefault: true as const } : {}),
      ...(old.privateWindows === undefined ? {} : { privateWindows: old.privateWindows }),
      ...(old.enginePlaced === true ? { enginePlaced: true as const } : {})
    }
    const exclusive = groupOf(kept.type, kept.key) === 'exclusive' && kept.state === 'on'
    const others = listOf(current, kept).filter((other) => !(other.id === kept.id && other.key === kept.key)).map((other): IntegrationEntry => {
      if (other.key !== kept.key) return other
      const idled = exclusive && other.state === 'on' ? { ...other, state: 'idle' as const } : other
      if (old.isDefault !== true || idled.isDefault !== true) return idled
      const { isDefault: _, ...rest } = idled
      return rest
    })
    const before = new Set(after.map(moved))
    others.splice(others.reduce((at, other, index) => before.has(other.id) ? index + 1 : at, 0), 0, kept)
    return ONE_LIST_TYPES.has(kept.type) ? placeList(current, kept.type, others) : commit(current, kept.type, kept.key, others)
  }, entries)
}
