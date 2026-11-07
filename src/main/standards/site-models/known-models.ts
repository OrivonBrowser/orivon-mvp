// The library's catalogue of the models of every service it has one for, as one map that is read once: the ids a site is offered for a model are the ones it holds.
import type { ConnectionKind } from '../model-providers/connection-kinds.js'
import type { Catalogue, CatalogueEntry } from '../model-providers/model-lists.js'
import type { PiRunner } from '../model-providers/pi-bridge.js'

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
