// The newest index seen of each Swarm feed in each space the browser hands a call, kept in the page's own storage so a feed is never read as older than that space followed it, across a restart of the browser.
// The indexes a space saw are kept under that space's own key, so what the browser retires or clears for a space takes the indexes it saw along with the chunks and updates it kept. A mount with no space
// keeps nothing and its indexes are not written: which feeds a person followed is browsing history, and no retirement reaches an entry that belongs to no space. A space the browser never retires (its stamp was
// handed past what the sender remembers) ages out like the rows of the kept chunks do: the spaces that hold a key are listed, written longest ago first, and the list is bounded.
import type { FeedIndexStore } from '../../../protocols/swarm/feed.js'
import { MAX_RETIRED_SPACES } from './kept-chunks.js'

const KEY = 'feed-indexes'
/** The key of each space is `feed-indexes/<space>`. */
const SPACE_PREFIX = `${KEY}/`
/** The list of the spaces that hold a key, the one written longest ago first. */
const SPACES_KEY = `${KEY}-spaces`
/** The feeds remembered by the store of mounts that have no space: the oldest are forgotten past it. */
const MAX_FEEDS = 4096
const NO_STORAGE = { getItem: () => null, setItem: () => {} }
/** The feeds remembered for one space: a site follows a few. */
const MAX_FEEDS_PER_SPACE = 256
/** The spaces whose indexes are held open at once: another is read from storage again when it is asked for. */
const MAX_OPEN_SPACES = 256
/**
 * The spaces that hold a key at most, the one written longest ago going first. A space holds at most `MAX_FEEDS_PER_SPACE` feeds of about 120 characters, so this many stay under 4 million of the 5 million
 * characters a page's storage is given, and a page that frames many spaces cannot fill it.
 */
export const MAX_INDEXED_SPACES = 128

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
}

/** The spaces `storage` lists as holding a key, the one written longest ago first, and any space that holds a key and is not listed (a list that was lost or never written) ahead of them. */
function heldSpaces (storage: IndexStorage): string[] {
  const listed: string[] = []
  try {
    const parsed: unknown = JSON.parse(storage.getItem(SPACES_KEY) ?? '[]')
    if (Array.isArray(parsed)) for (const space of parsed) if (typeof space === 'string' && space !== '' && !listed.includes(space)) listed.push(space)
  } catch {
    // An unreadable list names no space; the keys themselves are found below.
  }
  const unlisted: string[] = []
  try {
    for (let at = 0; at < storage.length; at++) {
      const key = storage.key(at)
      const space = key?.startsWith(SPACE_PREFIX) === true ? key.slice(SPACE_PREFIX.length) : ''
      if (space !== '' && !listed.includes(space)) unlisted.push(space)
    }
  } catch {
    // Storage that cannot be listed leaves only what the list names.
  }
  try {
    return [...unlisted, ...listed.filter((space) => storage.getItem(`${SPACE_PREFIX}${space}`) !== null)]
  } catch {
    return [...unlisted, ...listed]
  }
}

/**
 * The indexes of each space under the key `feed-indexes/<space>` of `storage`, at most `bounds.spaces` of them. A retired space's store keeps nothing from then on: the browser never names a retired space again.
 * A space written past the bound takes the place of the one written longest ago, whose key is removed: what the browser never retires ages out here.
 */
export function partitionedFeedIndexes (storage: IndexStorage, bounds: { readonly spaces?: number } = {}): PartitionedFeedIndexes {
  const maxSpaces = bounds.spaces ?? MAX_INDEXED_SPACES
  const open = new Map<string, FeedIndexStore>()
  const retired = new Set<string>()
  const keyOf = (space: string): string => `${SPACE_PREFIX}${space}`
  const held = new Set(heldSpaces(storage))
  const attempt = (action: () => void): void => {
    try {
      action()
    } catch {
      // Storage that refuses a write or a removal holds nothing the page can still read as another space's.
    }
  }
  /** Writes the list of held spaces; none held, no key. */
  const saveHeld = (): void => {
    attempt(() => {
      if (held.size === 0) storage.removeItem(SPACES_KEY)
      else storage.setItem(SPACES_KEY, JSON.stringify([...held]))
    })
  }
  /** Lets go of the spaces past the bound, the one written longest ago first. */
  const trim = (): void => {
    while (held.size > maxSpaces) {
      const oldest = held.keys().next().value as string
      held.delete(oldest)
      open.delete(oldest)
      attempt(() => { storage.removeItem(keyOf(oldest)) })
    }
  }
  // The one key every space shared before each had its own: it names feeds no retirement could reach.
  attempt(() => { storage.removeItem(KEY) })
  trim()
  attempt(() => { if (held.size > 0 || storage.getItem(SPACES_KEY) !== null) saveHeld() })
  /** `space` was written: it is now the newest of the held, and the oldest go if there are too many. */
  const written = (space: string): void => {
    if ([...held].at(-1) === space) return
    held.delete(space)
    held.add(space)
    trim()
    saveHeld()
  }
  /** The store of `space`, which holds and takes nothing once the space is retired, so a mount still running for it puts nothing back. */
  const make = (space: string): FeedIndexStore => {
    const inner = storedFeedIndexes(storage, keyOf(space), MAX_FEEDS_PER_SPACE)
    return {
      highest: (owner, topic) => retired.has(space) ? undefined : inner.highest(owner, topic),
      record: (owner, topic, index) => {
        if (retired.has(space)) return
        const before = inner.highest(owner, topic)
        inner.record(owner, topic, index)
        if (inner.highest(owner, topic) !== before) written(space)
      }
    }
  }
  return {
    of: (space) => {
      const found = open.get(space)
      if (found !== undefined) return found
      const made = make(space)
      open.set(space, made)
      while (open.size > MAX_OPEN_SPACES) open.delete(open.keys().next().value as string)
      return made
    },
    forget: (spaces) => {
      for (const space of spaces) {
        open.delete(space)
        held.delete(space)
        retired.delete(space)
        retired.add(space)
        while (retired.size > MAX_RETIRED_SPACES) retired.delete(retired.keys().next().value as string)
        attempt(() => { storage.removeItem(keyOf(space)) })
      }
      saveHeld()
    }
  }
}
