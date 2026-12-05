// A page's `localStorage` for the Swarm reader's units: what a restart of the reader keeps, and the keys of it a test can read.
import type { IndexStorage } from '../feed-indexes.js'

export function pageStorage (): IndexStorage & { readonly items: Map<string, string> } {
  const items = new Map<string, string>()
  return {
    items,
    get length () { return items.size },
    key: (at) => [...items.keys()][at] ?? null,
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => { items.set(key, value) },
    removeItem: (key) => { items.delete(key) }
  }
}
