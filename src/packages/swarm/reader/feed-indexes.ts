// The newest index seen of each Swarm feed in each space the browser hands a call, kept in the page's own IndexedDB so a feed is never read as older than that space followed it, across a restart of the browser.
// A space's row holds its floors and the moment it was written. What the browser retires or clears for a space takes the row along with the chunks and updates it kept. A mount with no space keeps nothing and
// its indexes are not written: which feeds a person followed is browsing history, and no retirement reaches an entry that belongs to no space. The page sees only opaque stamps, so it cannot count spaces for each
// site: a space the browser never retires (its stamp was handed past what the sender remembers) ages out, the row written longest ago first, once the rows are past a bound that is far past what one person's sites
// come to. The bound is the order of the keeps the browser holds for one integration (65,536 stamps), and the floors it allows are what 16 MiB of rows hold at 128 bytes each. A party that frames that many spaces
// can still push the oldest floors out: that is what the first line of the log says, once for each run, in counts.
import type { FeedIndexStore } from '../../../protocols/swarm/feed.js'
import { MAX_RETIRED_SPACES, finished, request } from './kept-chunks.js'
import { readLegacyFloors, removeLegacySpaces, removeSharedFloors } from './legacy-feed-indexes.js'
import type { IndexStorage } from './legacy-feed-indexes.js'

export type { IndexStorage } from './legacy-feed-indexes.js'

const DATABASE = 'swarm-feed-floors'
const SPACES = 'spaces'
/** The feeds remembered by the store of mounts that have no space: the oldest are forgotten past it. */
const MAX_FEEDS = 4096
/** The feeds remembered for one space: a site follows a few. */
const MAX_FEEDS_PER_SPACE = 256
/** The spaces whose floors are held open in memory at once: another is read from storage again when it is asked for. */
const MAX_OPEN_SPACES = 256
/** The spaces that hold a row at most, the one written longest ago going first: main's bound on the keeps of one integration, which the sender counts in stamps. */
export const MAX_INDEXED_SPACES = 65_536
/**
 * The floors held in all rows at most, the row written longest ago going first. A floor is a feed's owner and topic (105 characters) and an index of at most 20 digits, which comes to about 128 bytes in a row:
 * this many stay inside the 16 MiB main allows one integration, however few spaces hold them.
 */
export const MAX_INDEXED_FLOORS = 131_072
const INDEX = /^\d{1,20}$/

/** The indexes of the mounts that have no space: held for the life of the page, never written. */
export function memoryFeedIndexes (): FeedIndexStore {
  const highest = new Map<string, bigint>()
  return {
    highest: (owner, topic) => highest.get(`${owner}/${topic}`),
    record: (owner, topic, index) => {
      const feed = `${owner}/${topic}`
      const current = highest.get(feed)
      if (current !== undefined && index <= current) return
      highest.delete(feed)
      highest.set(feed, index)
      while (highest.size > MAX_FEEDS) highest.delete(highest.keys().next().value as string)
    }
  }
}

/** The indexes seen in each space, and the means to drop them when the browser retires or clears the space. */
export interface PartitionedFeedIndexes {
  /** The store of `space`: its indexes alone, and none of another's. `highest` answers with a promise for a space whose row is not in memory yet. */
  readonly of: (space: string) => FeedIndexStore
  /** Drops every index seen in each of `spaces`, from storage and from memory. Nothing here throws. */
  readonly forget: (spaces: readonly string[]) => void
  /** Resolves once every read and write made so far has finished. */
  readonly settled: () => Promise<void>
}

/** What the stores of a page are told, where the defaults do not fit the surroundings. */
export interface FloorOptions {
  /** The IndexedDB of the page; unset, the page's own. */
  readonly factory?: IDBFactory
  /** The name of the database. */
  readonly name?: string
  /** The bounds on the rows and the floors in them. */
  readonly bounds?: { readonly spaces?: number, readonly floors?: number }
  /** Where the store says, in counts alone, that it let go of floors past its bound. Unset, it says nothing. */
  readonly log?: (line: string) => void
}

/** One space's row: its floors, and the moment it was written (a logical clock, newest the highest). */
interface Row {
  readonly feeds: Map<string, bigint>
  readonly at: number
}

/** The rows the bound let go of: their spaces, and the floors they held. */
interface Dropped {
  readonly spaces: string[]
  floors: number
}

/** A row, when the value is what this store writes; a row holds at most `MAX_FEEDS_PER_SPACE` floors. */
function rowOf (value: unknown): Row | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const { feeds, at } = value as { feeds?: unknown, at?: unknown }
  if (typeof feeds !== 'object' || feeds === null || typeof at !== 'number') return undefined
  const held = new Map<string, bigint>()
  for (const [feed, index] of Object.entries(feeds)) if (typeof index === 'string' && INDEX.test(index) && held.size < MAX_FEEDS_PER_SPACE) held.set(feed, BigInt(index))
  return { feeds: held, at }
}

const valueOf = (feeds: ReadonlyMap<string, bigint>, at: number): unknown => ({ feeds: Object.fromEntries([...feeds].map(([feed, index]) => [feed, index.toString()])), at })

/** The database, made as this store shapes it: one that exists without its object store (made by anything else) is deleted and made again. */
function connect (factory: IDBFactory, name: string, remake: boolean): Promise<IDBDatabase | undefined> {
  return new Promise<IDBDatabase | undefined>((resolve) => {
    try {
      const opening = factory.open(name, 1)
      opening.onupgradeneeded = () => { opening.result.createObjectStore(SPACES).createIndex('at', 'at') }
      opening.onsuccess = () => {
        const database = opening.result
        if (database.objectStoreNames.contains(SPACES)) { resolve(database); return }
        database.close()
        if (!remake) { resolve(undefined); return }
        const deleting = factory.deleteDatabase(name)
        deleting.onsuccess = () => { void connect(factory, name, false).then(resolve) }
        deleting.onerror = () => { resolve(undefined) }
        deleting.onblocked = () => { resolve(undefined) }
      }
      opening.onerror = () => { resolve(undefined) }
      opening.onblocked = () => { resolve(undefined) }
    } catch {
      resolve(undefined)
    }
  })
}

/** The newest `at` of any row. */
async function newestAt (database: IDBDatabase): Promise<number> {
  const newest = await request(database.transaction(SPACES, 'readonly').objectStore(SPACES).index('at').openCursor(null, 'prev'))
  const at = newest === null ? 0 : (newest.value as { at?: unknown }).at
  return typeof at === 'number' ? at : 0
}

/**
 * Lets go of the rows written longest ago, with `spaces` rows and `floors` floors held, until both are inside the bounds; the row of `keep`, just written, is never one of them.
 * Resolves what it let go of.
 */
function trim (store: IDBObjectStore, held: { readonly spaces: number, readonly floors: number }, bounds: { readonly spaces: number, readonly floors: number }, keep: string | undefined): Promise<Dropped> {
  return new Promise<Dropped>((resolve, reject) => {
    const dropped: Dropped = { spaces: [], floors: 0 }
    const over = (): boolean => held.spaces - dropped.spaces.length > bounds.spaces || held.floors - dropped.floors > bounds.floors
    if (!over()) { resolve(dropped); return }
    const cursor = store.index('at').openCursor()
    cursor.onerror = () => { reject(cursor.error ?? new Error('the feed floors could not be trimmed')) }
    cursor.onsuccess = () => {
      const at = cursor.result
      if (at === null || !over()) { resolve(dropped); return }
      if (at.primaryKey !== keep) {
        dropped.spaces.push(String(at.primaryKey))
        dropped.floors += rowOf(at.value)?.feeds.size ?? 0
        at.delete()
      }
      at.continue()
    }
  })
}

/**
 * The indexes of each space as a row of the database `options.name` (an object store keyed by the space), at most `bounds.spaces` rows and `bounds.floors` floors in them, taking in what the old store kept in `legacy` (the page's `localStorage`)
 * once. A retired space's store keeps nothing from then on: the browser never names a retired space again. A row written past the bound takes the place of the one written longest ago: what the browser never retires ages out here.
 * A store that cannot be opened or written keeps its floors for the run only, as far as the spaces held open reach.
 */
export function partitionedFeedIndexes (legacy: IndexStorage, options: FloorOptions = {}): PartitionedFeedIndexes {
  const bounds = { spaces: options.bounds?.spaces ?? MAX_INDEXED_SPACES, floors: options.bounds?.floors ?? MAX_INDEXED_FLOORS }
  const name = options.name ?? DATABASE
  const retired = new Set<string>()
  /** The floors of the spaces held open, each complete: a space that is not here is read from its row before it answers. Oldest touched first. */
  const open = new Map<string, Map<string, bigint>>()
  /** What the rows hold, counted at the first use and kept as every write and retirement changes it. */
  const held = { spaces: 0, floors: 0 }
  let clock = 0
  let said = false
  // The one key every space shared holds what no retirement could reach: it goes whether or not the page's database opens.
  removeSharedFloors(legacy)
  let opened: Promise<IDBDatabase | undefined> | undefined
  /** Every operation runs after the one before it, so a retirement never overtakes a write it was made after. */
  let chain: Promise<unknown> = Promise.resolve()

  /** Says once for the run, in counts alone, that the bound let go of rows. */
  const announce = (dropped: Dropped): void => {
    if (dropped.spaces.length === 0 || said) return
    said = true
    options.log?.(`swarm feed floors: past the bound of ${String(bounds.spaces)} spaces and ${String(bounds.floors)} floors, ${String(dropped.spaces.length)} spaces written longest ago were let go with ${String(dropped.floors)} floors; ${String(held.spaces)} spaces and ${String(held.floors)} floors are held, and a feed that was followed in a space let go of can be read from an older update than it was`)
  }

  /** Takes in the floors the old store kept, then removes them; a failure leaves them for the next run. */
  const adopt = async (database: IDBDatabase): Promise<void> => {
    const old = readLegacyFloors(legacy)
    if (old.spaces.length > 0) {
      const transaction = database.transaction(SPACES, 'readwrite')
      const done = finished(transaction)
      const store = transaction.objectStore(SPACES)
      for (const { space, feeds } of old.spaces) {
        const merged = rowOf(await request(store.get(space)))?.feeds ?? new Map<string, bigint>()
        for (const [feed, index] of feeds) {
          const current = merged.get(feed)
          if (current === undefined || index > current) { merged.delete(feed); merged.set(feed, index) }
        }
        while (merged.size > MAX_FEEDS_PER_SPACE) merged.delete(merged.keys().next().value as string)
        store.put(valueOf(merged, ++clock), space)
      }
      await done
    }
    old.remove()
  }

  /** Counts the rows and floors held, removes a row that is not one, and lets go of what is past the bound. */
  const settle = async (database: IDBDatabase): Promise<void> => {
    const transaction = database.transaction(SPACES, 'readwrite')
    const done = finished(transaction)
    const store = transaction.objectStore(SPACES)
    const counted = { spaces: 0, floors: 0 }
    await new Promise<void>((resolve, reject) => {
      const cursor = store.openCursor()
      cursor.onerror = () => { reject(cursor.error ?? new Error('the feed floors could not be counted')) }
      cursor.onsuccess = () => {
        const at = cursor.result
        if (at === null) { resolve(); return }
        const row = rowOf(at.value)
        if (row === undefined) at.delete()
        else { counted.spaces++; counted.floors += row.feeds.size }
        at.continue()
      }
    })
    const dropped = await trim(store, counted, bounds, undefined)
    await done
    held.spaces = counted.spaces - dropped.spaces.length
    held.floors = counted.floors - dropped.floors
    announce(dropped)
  }

  /** The database, opened at the first use with the old store taken in; undefined when the page has none that works. */
  const database = (): Promise<IDBDatabase | undefined> => {
    opened ??= (async () => {
      let found: IDBDatabase | undefined
      try {
        found = await connect(options.factory ?? indexedDB, name, true)
      } catch {
        return undefined
      }
      if (found === undefined) return undefined
      try {
        clock = await newestAt(found)
        await adopt(found)
        await settle(found)
      } catch {
        // What could not be taken in stays in the old store; what could not be counted is counted as the rows change.
      }
      return found
    })()
    return opened
  }

  /** Runs `step` after every earlier operation; a failure of it is no failure of the caller's. */
  const run = <T>(fallback: T, step: (found: IDBDatabase | undefined) => Promise<T>): Promise<T> => {
    const next = chain.then(async () => {
      try {
        return await step(await database())
      } catch {
        return fallback
      }
    })
    chain = next
    return next
  }

  /** `space` was touched: it is now the one held open longest from being let go, and the spaces held open past the bound are let go of. */
  const touched = (space: string, floors: Map<string, bigint>): void => {
    open.delete(space)
    open.set(space, floors)
    while (open.size > MAX_OPEN_SPACES) open.delete(open.keys().next().value as string)
  }

  /** The floors of `space`, held open: read from its row when they are not in memory. */
  const floorsOf = async (space: string, found: IDBDatabase | undefined): Promise<Map<string, bigint>> => {
    const floors = open.get(space)
    if (floors !== undefined) return floors
    let row: Row | undefined
    try {
      row = found === undefined ? undefined : rowOf(await request(found.transaction(SPACES, 'readonly').objectStore(SPACES).get(space)))
    } catch {
      // A row that cannot be read holds nothing for the run; a write merges with what the row holds, so it never lowers a floor kept there.
    }
    const read = new Map(row?.feeds)
    touched(space, read)
    return read
  }

  /** Writes `floors` as the row of `space`, with the floors any other page of the origin wrote for it kept at the higher index, and lets go of what the write puts past the bound. */
  const write = (space: string, floors: ReadonlyMap<string, bigint>): void => {
    const snapshot = new Map(floors)
    void run<void>(undefined, async (found) => {
      if (found === undefined || retired.has(space)) return
      const transaction = found.transaction(SPACES, 'readwrite')
      const done = finished(transaction)
      const store = transaction.objectStore(SPACES)
      const before = rowOf(await request(store.get(space)))
      const merged = new Map(before?.feeds)
      for (const [feed, index] of snapshot) {
        const current = merged.get(feed)
        if (current === undefined || index > current) { merged.delete(feed); merged.set(feed, index) }
      }
      while (merged.size > MAX_FEEDS_PER_SPACE) merged.delete(merged.keys().next().value as string)
      store.put(valueOf(merged, ++clock), space)
      const grown = { spaces: before === undefined ? 1 : 0, floors: merged.size - (before?.feeds.size ?? 0) }
      const dropped = await trim(store, { spaces: held.spaces + grown.spaces, floors: held.floors + grown.floors }, bounds, space)
      await done
      held.spaces += grown.spaces - dropped.spaces.length
      held.floors += grown.floors - dropped.floors
      for (const gone of dropped.spaces) open.delete(gone)
      announce(dropped)
    })
  }

  /** Raises the floor of `feed` in `space` to `index`, when it is higher, and writes the row. */
  const raise = (space: string, floors: Map<string, bigint>, feed: string, index: bigint): void => {
    const current = floors.get(feed)
    if (current !== undefined && index <= current) return
    floors.delete(feed)
    floors.set(feed, index)
    while (floors.size > MAX_FEEDS_PER_SPACE) floors.delete(floors.keys().next().value as string)
    touched(space, floors)
    write(space, floors)
  }

  return {
    of: (space) => ({
      highest: (owner, topic) => {
        if (retired.has(space)) return undefined
        const feed = `${owner}/${topic}`
        const floors = open.get(space)
        if (floors !== undefined) return floors.get(feed)
        return run<bigint | undefined>(undefined, async (found) => retired.has(space) ? undefined : (await floorsOf(space, found)).get(feed))
      },
      record: (owner, topic, index) => {
        if (retired.has(space)) return
        const feed = `${owner}/${topic}`
        const floors = open.get(space)
        if (floors !== undefined) { raise(space, floors, feed, index); return }
        void run<void>(undefined, async (found) => {
          if (!retired.has(space)) raise(space, await floorsOf(space, found), feed, index)
        })
      }
    }),
    forget: (spaces) => {
      const gone = [...new Set(spaces)].filter((space) => space !== '')
      for (const space of gone) {
        open.delete(space)
        retired.delete(space)
        retired.add(space)
        while (retired.size > MAX_RETIRED_SPACES) retired.delete(retired.keys().next().value as string)
      }
      removeLegacySpaces(legacy, gone)
      if (gone.length === 0) return
      void run<void>(undefined, async (found) => {
        if (found === undefined) return
        const transaction = found.transaction(SPACES, 'readwrite')
        const done = finished(transaction)
        const store = transaction.objectStore(SPACES)
        const rows = await Promise.all(gone.map(async (space) => await request(store.get(space))))
        for (const space of gone) store.delete(space)
        await done
        for (const value of rows) {
          const row = rowOf(value)
          if (row !== undefined) { held.spaces--; held.floors -= row.feeds.size }
        }
      })
    },
    settled: async () => {
      let seen: Promise<unknown>
      do {
        seen = chain
        await seen
      } while (seen !== chain)
    }
  }
}
