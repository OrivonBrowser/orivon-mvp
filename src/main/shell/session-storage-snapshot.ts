// Durable: no Electron import. What a tab's page had in sessionStorage when its view is replaced by another view of the
// same origin, and the rules for handing it on: only to the same origin, only once, and never more than Chromium holds.

/**
 * Chromium keeps at most 10 MiB for an origin's sessionStorage, counting two bytes for each UTF-16 unit of every key and
 * value. A report past it is not one a page could have made: it is dropped, never cut.
 */
export const SESSION_STORAGE_LIMIT_CHARS = 5 * 1024 * 1024

export type StorageEntries = ReadonlyArray<readonly [string, string]>

/** What one origin's sessionStorage held, read from a page of that origin in the tab. */
export interface StorageSnapshot {
  readonly origin: string
  readonly entries: StorageEntries
}

/** What a page's report of its sessionStorage comes to: its entries, or why they are not carried. */
export type ParsedStorage =
  | { readonly ok: true, readonly entries: StorageEntries }
  | { readonly ok: false, readonly why: 'malformed' | 'past the limit' }

/** The entries a page reported, or why not: the renderer is not trusted to send the shape or the size. */
export function parseStorageEntries (value: unknown): ParsedStorage {
  if (!Array.isArray(value)) return { ok: false, why: 'malformed' }
  const entries: Array<readonly [string, string]> = []
  let chars = 0
  for (const pair of value as unknown[]) {
    if (!Array.isArray(pair) || pair.length !== 2) return { ok: false, why: 'malformed' }
    const [key, text] = pair as [unknown, unknown]
    if (typeof key !== 'string' || typeof text !== 'string') return { ok: false, why: 'malformed' }
    chars += key.length + text.length
    if (chars > SESSION_STORAGE_LIMIT_CHARS) return { ok: false, why: 'past the limit' }
    entries.push([key, text])
  }
  return { ok: true, entries }
}

/**
 * Snapshots held for the views that will load a page of the origin: one for each view, handed to the first top-frame document that asks and
 * to no other. A document of another origin that asks gets nothing and ends the hold too, so a snapshot never reaches a page it was not read from.
 */
export class StorageHandoff<Holder extends object> {
  private readonly held = new WeakMap<Holder, StorageSnapshot>()

  hold (holder: Holder, snapshot: StorageSnapshot): void {
    this.held.set(holder, snapshot)
  }

  /** The entries held for `holder` when `origin` is the origin they were read from. Either way they are held no longer. */
  take (holder: Holder, origin: string | null): StorageEntries | undefined {
    const snapshot = this.held.get(holder)
    if (snapshot === undefined) return undefined
    this.held.delete(holder)
    return origin !== null && origin === snapshot.origin ? snapshot.entries : undefined
  }

  /** Whether something is still held for `holder`. */
  holds (holder: Holder): boolean {
    return this.held.has(holder)
  }

  drop (holder: Holder): void {
    this.held.delete(holder)
  }
}
