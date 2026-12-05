// The newest index seen of each Swarm feed in each space the browser hands a call, kept in the page's own storage so a feed is never read as older than that space followed it, across a restart of the browser.
// The indexes a space saw are kept under that space's own key, so what the browser retires or clears for a space takes the indexes it saw along with the chunks and updates it kept. A mount with no space
// keeps nothing and its indexes are not written: which feeds a person followed is browsing history, and no retirement reaches an entry that belongs to no space.
import type { FeedIndexStore } from '../../../protocols/swarm/feed.js'

const KEY = 'feed-indexes'
/** The feeds remembered by the store of mounts that have no space: the oldest are forgotten past it. */
const MAX_FEEDS = 4096
const NO_STORAGE = { getItem: () => null, setItem: () => {} }
/** The feeds remembered for one space: a site follows a few. */
const MAX_FEEDS_PER_SPACE = 256
/** The spaces whose indexes are held open at once: another is read from storage again when it is asked for. */
const MAX_OPEN_SPACES = 256
/** The retired spaces remembered, so a late write for one does not put its indexes back. */
const MAX_RETIRED_SPACES = 1024

/** The part of a page's `localStorage` the indexes use. */
export type IndexStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'>

/** A store over `storage` (a page's `localStorage`) under `key`: a value that is not an index is ignored, and a failed write is not an error. */
function storedFeedIndexes (storage: Pick<Storage, 'getItem' | 'setItem'>, key: string, limit: number): FeedIndexStore {
  const highest = new Map<string, bigint>()
  try {
    const parsed: unknown = JSON.parse(storage.getItem(key) ?? '{}')
    if (typeof parsed === 'object' && parsed !== null) {
      for (const [each, value] of Object.entries(parsed)) if (typeof value === 'string' && /^\d{1,20}$/.test(value)) highest.set(each, BigInt(value))
    }
  } catch {
    // Unreadable storage holds nothing: the first update found of each feed is taken.
  }
  const keyOf = (owner: string, topic: string): string => `${owner}/${topic}`
  return {
    highest: (owner, topic) => highest.get(keyOf(owner, topic)),
    record: (owner, topic, index) => {
      const feed = keyOf(owner, topic)
      const current = highest.get(feed)
      if (current !== undefined && index <= current) return
      highest.delete(feed)
      highest.set(feed, index)
      while (highest.size > limit) highest.delete(highest.keys().next().value as string)
      try {
        storage.setItem(key, JSON.stringify(Object.fromEntries([...highest].map(([each, value]) => [each, value.toString()]))))
      } catch {
        // A full or refused storage keeps the index for this run only.
      }
    }
  }
}

/** The indexes of the mounts that have no space: held for the life of the page, never written. */
export function memoryFeedIndexes (): FeedIndexStore {
  return storedFeedIndexes(NO_STORAGE, KEY, MAX_FEEDS)
}

/** The indexes seen in each space, and the means to drop them when the browser retires or clears the space. */
export interface PartitionedFeedIndexes {
  /** The store of `space`: its indexes alone, and none of another's. */
  readonly of: (space: string) => FeedIndexStore
  /** Drops every index seen in each of `spaces`, from storage and from memory. Nothing here throws. */
  readonly forget: (spaces: readonly string[]) => void
  /** Drops every index seen in any space, from storage and from memory, and puts nothing back for a space opened before: the browser cleared what every stamp is made with. Nothing here throws. */
  readonly forgetAll: () => void
}

/** The indexes of each space under the key `feed-indexes/<space>` of `storage`. A retired space's store keeps nothing from then on: the browser never names a retired space again. */
export function partitionedFeedIndexes (storage: IndexStorage): PartitionedFeedIndexes {
  const open = new Map<string, FeedIndexStore>()
  const retired = new Set<string>()
  /** Counts the clears: a store made before the latest one holds and takes nothing, so a mount still running for a space of before puts nothing back. */
  let cleared = 0
  const keyOf = (space: string): string => `${KEY}/${space}`
  try {
    // The one key every space shared before each had its own: it names feeds no retirement could reach.
    storage.removeItem(KEY)
  } catch {
    // Storage that refuses it holds nothing this page reads.
  }
  /** The store of `space`, which holds and takes nothing once the space is retired, so a mount still running for it puts nothing back. */
  const make = (space: string): FeedIndexStore => {
    const inner = storedFeedIndexes(storage, keyOf(space), MAX_FEEDS_PER_SPACE)
    const born = cleared
    const live = (): boolean => !retired.has(space) && born === cleared
    return {
      highest: (owner, topic) => live() ? inner.highest(owner, topic) : undefined,
      record: (owner, topic, index) => { if (live()) inner.record(owner, topic, index) }
    }
  }
  return {
    of: (space) => {
      const held = open.get(space)
      if (held !== undefined) return held
      const made = make(space)
      open.set(space, made)
      while (open.size > MAX_OPEN_SPACES) open.delete(open.keys().next().value as string)
      return made
    },
    forget: (spaces) => {
      for (const space of spaces) {
        open.delete(space)
        retired.delete(space)
        retired.add(space)
        while (retired.size > MAX_RETIRED_SPACES) retired.delete(retired.keys().next().value as string)
        try {
          storage.removeItem(keyOf(space))
        } catch {
          // Storage that refuses a removal holds nothing the page can still read as another space's.
        }
      }
    },
    forgetAll: () => {
      cleared++
      open.clear()
      retired.clear()
      try {
        const prefix = `${KEY}/`
        const names: string[] = []
        for (let at = 0; at < storage.length; at++) {
          const name = storage.key(at)
          if (name !== null && name.startsWith(prefix)) names.push(name)
        }
        for (const name of names) storage.removeItem(name)
      } catch {
        // Storage that refuses it holds nothing this page reads as a space's.
      }
    }
  }
}
