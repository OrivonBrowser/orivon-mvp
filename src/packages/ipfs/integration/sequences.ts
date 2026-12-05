// The newest IPNS record sequence seen of each key, kept in the page's own storage so a record older than one already seen is never taken after a restart. A key is a name a person read, not a site's,
// so the list is dropped as a whole when the person clears cached data.
import type { SequenceStore } from '../../../protocols/ipfs/ipns.js'

const KEY = 'ipns-sequences'
/** The keys remembered: the oldest are forgotten past it. */
const MAX_KEYS = 4096

/** A store over `storage` (a page's `localStorage`): a value that is not a sequence is ignored, and a failed write is not an error. */
export function storedSequences (storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>): SequenceStore {
  const highest = new Map<string, bigint>()
  try {
    const parsed: unknown = JSON.parse(storage.getItem(KEY) ?? '{}')
    if (typeof parsed === 'object' && parsed !== null) {
      for (const [key, value] of Object.entries(parsed)) if (typeof value === 'string' && /^\d{1,20}$/.test(value)) highest.set(key, BigInt(value))
    }
  } catch {
    // Unreadable storage holds nothing: the first record seen of each key is taken.
  }
  return {
    highest: (key) => highest.get(key),
    record: (key, sequence) => {
      const current = highest.get(key)
      if (current !== undefined && sequence <= current) return
      highest.delete(key)
      highest.set(key, sequence)
      while (highest.size > MAX_KEYS) highest.delete(highest.keys().next().value as string)
      try {
        storage.setItem(KEY, JSON.stringify(Object.fromEntries([...highest].map(([each, value]) => [each, value.toString()]))))
      } catch {
        // A full or refused storage keeps the sequence for this run only.
      }
    },
    clear: () => {
      highest.clear()
      try {
        storage.removeItem(KEY)
      } catch {
        // Storage that refuses the removal is overwritten by the next record.
        try { storage.setItem(KEY, '{}') } catch { /* nothing more can be done */ }
      }
    }
  }
}
