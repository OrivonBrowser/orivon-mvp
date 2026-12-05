// The newest index seen of each Swarm feed, kept in the page's own storage so a feed is never read as older than it has been, across a restart of the browser.
import type { FeedIndexStore } from '../../../protocols/swarm/feed.js'

const KEY = 'feed-indexes'
/** The feeds remembered: the oldest are forgotten past it. */
const MAX_FEEDS = 4096

/** A store over `storage` (a page's `localStorage`): a value that is not an index is ignored, and a failed write is not an error. */
export function storedFeedIndexes (storage: Pick<Storage, 'getItem' | 'setItem'>): FeedIndexStore {
  const highest = new Map<string, bigint>()
  try {
    const parsed: unknown = JSON.parse(storage.getItem(KEY) ?? '{}')
    if (typeof parsed === 'object' && parsed !== null) {
      for (const [key, value] of Object.entries(parsed)) if (typeof value === 'string' && /^\d{1,20}$/.test(value)) highest.set(key, BigInt(value))
    }
  } catch {
    // Unreadable storage holds nothing: the first update found of each feed is taken.
  }
  const keyOf = (owner: string, topic: string): string => `${owner}/${topic}`
  return {
    highest: (owner, topic) => highest.get(keyOf(owner, topic)),
    record: (owner, topic, index) => {
      const key = keyOf(owner, topic)
      const current = highest.get(key)
      if (current !== undefined && index <= current) return
      highest.delete(key)
      highest.set(key, index)
      while (highest.size > MAX_FEEDS) highest.delete(highest.keys().next().value as string)
      try {
        storage.setItem(KEY, JSON.stringify(Object.fromEntries([...highest].map(([each, value]) => [each, value.toString()]))))
      } catch {
        // A full or refused storage keeps the index for this run only.
      }
    }
  }
}
