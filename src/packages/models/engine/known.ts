// The models the library has a catalogue for, and the id a model is known by among them whatever name a service calls it by. Plain TypeScript over the catalogue,
// which is handed in.
import type { ConnectionKind } from './connection-kinds.js'
import type { Catalogue, CatalogueEntry } from './model-lists.js'
import type { PiRunner } from './pi-bridge.js'

export interface CanonicalIndex {
  readonly catalogue: Catalogue
  /** The catalogue's ids that read alike once their dots are dashes. */
  readonly byKey: ReadonlyMap<string, readonly string[]>
}

/** A copy of a model pinned to a day: `-20250929`, or `-2024-08-06`. */
const DATED = /-(\d{8}|\d{4}-\d{2}-\d{2})$/
/** `claude-sonnet-4-5`: the family, then the version as a major and an optional minor. */
const FAMILY_ID = /^claude-([a-z]+)-(\d+)(?:-(\d+))?$/

const keyOf = (id: string): string => id.toLowerCase().replaceAll('.', '-')
const undated = (id: string): string => id.replace(DATED, '')

export function buildIndex (catalogue: Catalogue): CanonicalIndex {
  const byKey = new Map<string, string[]>()
  for (const id of catalogue.keys()) byKey.set(keyOf(id), [...byKey.get(keyOf(id)) ?? [], id])
  return { catalogue, byKey }
}

/** The catalogue id a name stands for. Names that read alike are told apart only by an exact match: one that fits neither is not guessed. */
function resolve (index: CanonicalIndex, name: string): string | undefined {
  const lower = name.toLowerCase()
  const hits = index.byKey.get(keyOf(lower))
  if (hits === undefined) return undefined
  if (hits.length === 1) return hits[0]
  return hits.find((id) => id.toLowerCase() === lower)
}

/**
 * The catalogue's id for the model a service calls `raw`, or undefined when the catalogue does not know it. An aggregator's vendor prefix is read off,
 * and a dated copy is the model it is a copy of when the catalogue holds that one.
 */
export function canonicalIdOf (index: CanonicalIndex, raw: string): string | undefined {
  const bare = raw.includes('/') ? raw.slice(raw.indexOf('/') + 1) : raw
  const found = resolve(index, bare) ?? resolve(index, undated(bare))
  if (found === undefined) return undefined
  const base = undated(found)
  return base !== found && index.catalogue.has(base) ? base : found
}

/** The newest model of a Claude family (`sonnet`, `opus`, `haiku`) the catalogue holds undated, which is what a program's alias for the family names. */
export function familyLatest (index: CanonicalIndex, family: string): string | undefined {
  let newest: { readonly id: string, readonly major: number, readonly minor: number } | undefined
  for (const id of index.catalogue.keys()) {
    const parts = FAMILY_ID.exec(id)
    if (parts?.[1] !== family) continue
    const major = Number(parts[2])
    const minor = Number(parts[3] ?? 0)
    if (newest === undefined || major > newest.major || (major === newest.major && minor > newest.minor)) newest = { id, major, minor }
  }
  return newest?.id
}

/** The kinds whose service the library has a catalogue for (`pi-bridge.ts` holds them). */
const CATALOGUED: readonly ConnectionKind[] = ['openai', 'anthropic', 'gemini', 'xai']

export function knownModels (runner: Pick<PiRunner, 'catalogue'>): () => Promise<Catalogue> {
  let held: Catalogue | undefined
  return async () => {
    if (held !== undefined) return held
    const merged = new Map<string, CatalogueEntry>()
    for (const kind of CATALOGUED) for (const [id, entry] of await runner.catalogue(kind)) merged.set(id, entry)
    held = merged
    return merged
  }
}
