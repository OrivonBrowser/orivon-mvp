// The search box of the index, with no DOM: which integrations a query finds in the registry's rows, and where the arrow keys move among the results.
// It reads what the page already holds (the snapshot and the package cards), so a keystroke asks main for nothing. Pure.
import { pathFor } from './router.js'
import type { IntegrationRow, IntegrationType, PackageCard } from './types.js'

/** Most results listed; the rest are counted. */
export const MAX_RESULTS = 8

export interface SearchHit {
  readonly id: string
  readonly name: string
  readonly type: IntegrationType
  /** The type, then the key that matched when the name did not, then the package: one line. */
  readonly meta: string
  /** The place that opens the integration's own page. */
  readonly path: string
}

export interface SearchResult {
  readonly hits: readonly SearchHit[]
  /** How many more integrations match than are listed. */
  readonly more: number
}

const lower = (text: string): string => text.toLocaleLowerCase()

/**
 * The integrations whose name, type, code, namespace or scheme (a row's `key`), package name or package title hold every word of `query`, any case.
 * One result for each integration however many keys it answers; the engine row of a group of name resolvers is not one. A name that starts with the
 * query comes first, then one that holds it, then the rest, each in the registry's order.
 */
export function searchIntegrations (query: string, rows: readonly IntegrationRow[], cards: readonly PackageCard[], typeLabel: (type: IntegrationType) => string): SearchResult {
  const words = lower(query).split(/\s+/).filter((word) => word !== '')
  if (words.length === 0) return { hits: [], more: 0 }
  const packageOf = new Map<string, PackageCard>()
  for (const card of cards) for (const member of card.members) if (member.entry !== undefined && !packageOf.has(member.entry)) packageOf.set(member.entry, card)
  const keysOf = new Map<string, string[]>()
  const firstRow = new Map<string, IntegrationRow>()
  for (const row of rows) {
    if (row.engine === true) continue
    keysOf.set(row.id, [...keysOf.get(row.id) ?? [], row.key])
    if (!firstRow.has(row.id)) firstRow.set(row.id, row)
  }
  const found: Array<{ hit: SearchHit, rank: number }> = []
  const whole = lower(query.trim())
  for (const [id, row] of firstRow) {
    const keys = keysOf.get(id) ?? []
    const card = packageOf.get(id)
    const name = lower(row.name)
    const label = typeLabel(row.type)
    const haystack = [name, lower(label), ...keys.map(lower), lower(card?.name ?? ''), lower(card?.title ?? '')].join('\n')
    if (!words.every((word) => haystack.includes(word))) continue
    const key = keys.find((each) => words.some((word) => lower(each).includes(word) && !name.includes(word)))
    found.push({
      rank: name.startsWith(whole) ? 0 : name.includes(whole) ? 1 : 2,
      hit: { id, name: row.name, type: row.type, meta: [label, key, card?.title].filter((part): part is string => part !== undefined && part !== '').join(' · '), path: pathFor({ view: 'entry', id }) }
    })
  }
  found.sort((a, b) => a.rank - b.rank)
  return { hits: found.slice(0, MAX_RESULTS).map((each) => each.hit), more: Math.max(0, found.length - MAX_RESULTS) }
}

export type ArrowKey = 'ArrowDown' | 'ArrowUp' | 'Home' | 'End'

/** The result a key makes active: -1 is none. Down from none or the last goes to the first and up from none or the first to the last, so the list is a loop. */
export function moveActive (active: number, count: number, key: ArrowKey): number {
  if (count === 0) return -1
  switch (key) {
    case 'Home': return 0
    case 'End': return count - 1
    case 'ArrowDown': return active < 0 || active >= count - 1 ? 0 : active + 1
    case 'ArrowUp': return active <= 0 ? count - 1 : active - 1
  }
}
