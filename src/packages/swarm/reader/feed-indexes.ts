// The newest index seen of each Swarm feed in each space the browser hands a call, kept in the page's own IndexedDB so a feed is never read as older than that space followed it, across a restart of the browser.
// A space's row holds its floors. What the browser retires or clears for a space takes the row along with the chunks and updates it kept. A mount with no space keeps nothing and its indexes are not written: which
// feeds a person followed is browsing history, and no retirement reaches an entry that belongs to no space. The page sees only opaque stamps, so it cannot count spaces for each site: a space the browser never
// retires (its stamp was handed past what the sender remembers) ages out, the row written longest ago first, once the rows are past a bound that is far past what one person's sites come to, and the floors in all the rows
// are bounded too, the fullest row losing its oldest floors first, so a site that follows few feeds keeps all of them until every site's row is as full. The bound on rows is the order of the keeps the browser holds for one
// integration (65,536 stamps), and the floors it allows are what 16 MiB of rows hold at 128 bytes each. A party whose calls carry that many spaces (a call carries the space of the page that makes it, a tab load the space of its origin) can still push the oldest rows out: the first line of the log says so, once for each run, in counts.
// A feed is never read without its floor: a floor that cannot be read (the database does not open, a row does not read) makes `highest` reject as unavailable, nothing is remembered of the failure, and the next read tries again.
// The node's page shares the database: every answer for a space is the higher of the floors this page holds and the row read at that moment (unavailable when the row cannot be read), the floors the other page saved are taken into the
// ones this page holds when this page raises one, and a space whose raised floors no write has committed is never let go of from memory. A floor raised while the database does not open, or while a row does not read, is kept the same way,
// until as many spaces as are held hold floors no write has committed: then it is lost, as a read of a space not held is unavailable.
import { ResolutionError } from '../../../protocols/resolution/records.js'
import type { FeedIndexStore } from '../../../protocols/swarm/feed.js'
import { MAX_FEEDS_PER_SPACE, SPACES, connect, rowOf, transact } from './floor-database.js'
import type { Dropped, Held, Row } from './floor-database.js'
import { MAX_RETIRED_SPACES, request } from './kept-chunks.js'
import { readLegacyFloors, removeLegacyFloors, removeLegacySpaces, removeSharedFloors } from './legacy-feed-indexes.js'
import type { IndexStorage } from './legacy-feed-indexes.js'

export type { IndexStorage } from './legacy-feed-indexes.js'

const DATABASE = 'swarm-feed-floors'
/** The feeds remembered by the store of mounts that have no space: the oldest are forgotten past it. */
const MAX_FEEDS = 4096
/** The spaces whose floors are held open in memory at once: another is read from storage again when it is asked for. A space whose raised floors are not written yet is held open beyond this, as far as the next bound allows. */
const MAX_OPEN_SPACES = 256
/** The spaces whose raised floors are not written yet at most: past it a space that is not held open is not read, and a floor raised for one whose row cannot be read is not kept, so what memory holds of floors the database lacks is never let go of. */
const MAX_UNWRITTEN_SPACES = MAX_OPEN_SPACES
/** The spaces that hold a row at most, the one written longest ago going first: main's bound on the keeps of one integration, which the sender counts in stamps. */
export const MAX_INDEXED_SPACES = 65_536
/**
 * The floors held in all rows at most, the fullest row losing its oldest floors first. A floor is a feed's owner and topic (105 characters) and an index of at most 20 digits, which comes to about 128 bytes in a row:
 * this many stay inside the 16 MiB main allows one integration, however few spaces hold them.
 */
export const MAX_INDEXED_FLOORS = 131_072

/** What is said, once for the run, when the floors database fails: no space, feed or floor is named. */
const TROUBLE = {
  opened: 'the database could not be opened, so a feed whose floor is not held in memory is not read (unavailable) until it can be',
  newer: 'the database was made by a newer build of Orivon and is kept as it is, with its floors, so a feed whose floor is not held in memory is not read (unavailable) until a build that reads it runs',
  read: 'a row could not be read, so a feed of that space is not read (unavailable) until it can be',
  written: 'a row could not be written, so the floors raised for it are kept in memory, its space is held open, and they are written again with the next floor raised for the space',
  removed: 'a delete of rows did not commit, so the rows stay until a later delete reaches them',
  unwritten: 'the floors raised in as many spaces as are held could not be written, so a space that is not held open is not read (unavailable) until they are'
} as const
/** The failure of an operation that found no database; the failure of opening it has been said already. */
const UNOPENED = new Error('the feed floors cannot be opened')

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
  /**
   * The store of `space`: its indexes alone, and none of another's. `highest` answers with a promise for the higher of the floor this page holds and the one the row of the space holds now, so it is never below a floor the
   * other page committed, and the promise rejects as `unavailable` when the row cannot be read: a feed is not read from zero. A `record` that cannot be written, or whose row cannot be read, leaves the floor in memory, and its space held open, until a write of it commits.
   */
  readonly of: (space: string) => FeedIndexStore
  /**
   * Drops every index seen in each of `spaces`, from storage and from memory, and resolves whether the delete committed: false when the database could not be opened or the delete did not commit,
   * and the browser then still owes the stamps. A store of a space dropped keeps nothing from then on. Nothing here throws.
   */
  readonly forget: (spaces: readonly string[]) => Promise<boolean>
  /**
   * Drops every index of every space, the old keys of the page's `localStorage` too, and resolves whether the rows were cleared and the clear committed. Every store made before it keeps nothing
   * from then on: it answers no floor and writes none, so a mount that outlives the clearing cannot write a row back. A store made after it is a store of a new generation.
   */
  readonly forgetAll: () => Promise<boolean>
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

/**
 * The indexes of each space as a row of the database `options.name`, at most `bounds.spaces` rows and `bounds.floors` floors in them, taking in what the old store kept in `legacy` (the page's `localStorage`)
 * once. A retired space's store keeps nothing from then on: the browser never names a retired space again. A row written past the bound takes the place of the one written longest ago: what the browser never retires ages out here.
 * A floor that cannot be written, or whose row cannot be read to write it into, is kept in memory, its space held open, until a write of it commits; a store that cannot be read answers no floor at all, never an empty one.
 */
export function partitionedFeedIndexes (legacy: IndexStorage, options: FloorOptions = {}): PartitionedFeedIndexes {
  const bounds = { spaces: options.bounds?.spaces ?? MAX_INDEXED_SPACES, floors: options.bounds?.floors ?? MAX_INDEXED_FLOORS }
  const name = options.name ?? DATABASE
  const retired = new Set<string>()
  /** Counts the clearings of every space: a store made in an earlier one is dead. */
  let generation = 0
  /**
   * The floors of the spaces held open, oldest touched first: a space that is not here is read from its row before it answers. A map holds the floors this page read or raised for the space, and one kept for a record whose
   * row could not be read holds only the floors raised, so no answer is taken from a map alone: every read takes the row in (`floorsOf`) and every write merges at the higher index.
   */
  const open = new Map<string, Map<string, bigint>>()
  /** The spaces held open whose latest raised floors no committed write holds, each with the number of its latest write: such a space is never let go of, so its floors are never read as the older row. */
  const unwritten = new Map<string, number>()
  let writes = 0
  let saidBound = false
  let saidLost = false
  /** What went wrong at least once in this run, each said once, in words alone. */
  const troubles = new Set<keyof typeof TROUBLE>()
  let opened: Promise<IDBDatabase | undefined> | undefined
  /** Why the latest attempt to open the database failed: the words of the line that says it. */
  let refusal: 'opened' | 'newer' = 'opened'
  /** Every operation runs after the one before it, so a retirement never overtakes a write it was made after. It never rejects: a failure belongs to the operation that made it. */
  let chain: Promise<unknown> = Promise.resolve()
  // The one key every space shared holds what no retirement could reach: it goes whether or not the page's database opens.
  removeSharedFloors(legacy)

  /** Says once for the run, in words alone, that the floors database failed in the way `what` names. */
  const trouble = (what: keyof typeof TROUBLE): void => {
    if (troubles.has(what)) return
    troubles.add(what)
    options.log?.(`swarm feed floors: ${TROUBLE[what]}`)
  }

  /** Says once for the run, in counts alone, that the bound let go of rows or floors. */
  const announce = (dropped: Dropped, held: Held): void => {
    if (dropped.floors === 0 || saidBound) return
    saidBound = true
    options.log?.(`swarm feed floors: past the bound of ${String(bounds.spaces)} spaces and ${String(bounds.floors)} floors, ${String(dropped.spaces.length)} spaces written longest ago and ${String(dropped.floors)} floors in all were let go, the fullest rows first; ${String(held.spaces)} spaces and ${String(held.floors)} floors are held, and a feed that was followed in a space let go of can be read from an older update than it was`)
  }

  /** What a trim let go of is no longer a floor the stores held open may answer with. */
  const dropFromOpen = (dropped: Dropped): void => {
    for (const space of dropped.spaces) {
      open.delete(space)
      unwritten.delete(space)
    }
    for (const [space, feed] of dropped.feeds) open.get(space)?.delete(feed)
  }

  /** Takes in the floors the old store kept, then removes them; a failure leaves them for the next run. */
  const adopt = async (database: IDBDatabase): Promise<void> => {
    const old = readLegacyFloors(legacy)
    const done = await transact(database, bounds, async (changes) => {
      for (const { space, feeds } of old.spaces) await changes.write(space, feeds)
    })
    old.remove()
    announce(done.dropped, done.held)
  }

  /**
   * The database, opened at the first use with the old store taken in; undefined when the page has none that works now. A failure is not kept: the next operation opens it again. A connection the browser closed,
   * or that another page of the origin asked to let go of so it could delete the database, is no longer kept either: the next operation opens the database again, and answers as unavailable when it cannot.
   */
  const database = (): Promise<IDBDatabase | undefined> => {
    const attempt: Promise<IDBDatabase | undefined> = (opened ??= (async () => {
      let found: IDBDatabase | undefined
      refusal = 'opened'
      try {
        found = await connect(options.factory ?? indexedDB, name, true, () => { refusal = 'newer' })
        if (found === undefined) return undefined
        const connection = found
        const lost = (): void => { if (opened === attempt) opened = undefined }
        connection.onclose = lost
        connection.onversionchange = () => { connection.close(); lost() }
        await adopt(found)
        return found
      } catch {
        found?.close()
        return undefined
      }
    })())
    void attempt.then((found) => {
      if (found !== undefined) return
      trouble(refusal)
      if (opened === attempt) opened = undefined
    })
    return attempt
  }

  /** Runs `step` after every earlier operation, on the database; rejects when the database cannot be opened or `step` fails, and leaves the operations after it to run. */
  const run = <T>(step: (found: IDBDatabase) => Promise<T>): Promise<T> => {
    const next = chain.then(async () => {
      const found = await database()
      if (found === undefined) throw UNOPENED
      return await step(found)
    })
    chain = next.then(() => undefined, () => undefined)
    return next
  }

  /** `space` was touched: it is now the one held open longest from being let go, and the spaces held open past the bound are let go of, the ones whose raised floors are not written yet never. */
  const touched = (space: string, floors: Map<string, bigint>): void => {
    open.delete(space)
    open.set(space, floors)
    for (const held of open.keys()) {
      if (open.size <= MAX_OPEN_SPACES) break
      if (held !== space && !unwritten.has(held)) open.delete(held)
    }
  }

  /** The row of `space` as the database holds it now, read in a readonly transaction. Throws when it cannot be read. */
  const rowNow = async (space: string, found: IDBDatabase): Promise<Row | undefined> => {
    try {
      return rowOf(await request(found.transaction(SPACES, 'readonly').objectStore(SPACES).get(space)))
    } catch (error) {
      trouble('read')
      throw error
    }
  }

  /**
   * The floors of `space`, each at the higher of the index this page holds and the one its row holds now, so the answer is never below a floor the other page of the origin has committed, a feed this page never
   * followed included, and the floors of the row as it was read: taking them in keeps at most the feeds a space keeps, so a floor the row holds can be let go of from the map, and an answer for one feed is taken
   * from both. A space not held open is read from its row and held open. A row that cannot be read throws, and nothing is held open for it: the next read tries again.
   */
  const floorsOf = async (space: string, found: IDBDatabase): Promise<{ readonly floors: Map<string, bigint>, readonly row: ReadonlyMap<string, bigint> | undefined }> => {
    const floors = open.get(space)
    if (floors !== undefined) {
      const row = await rowNow(space, found)
      if (row !== undefined) takeIn(floors, row.feeds)
      return { floors, row: row?.feeds }
    }
    // Taken before anything is awaited, so a clearing of every space that arrives while floors are written again, or while the row is read, is seen.
    const born = generation
    if (unwritten.size >= MAX_UNWRITTEN_SPACES) {
      await writeAgain(found)
      if (unwritten.size >= MAX_UNWRITTEN_SPACES) {
        trouble('unwritten')
        throw new Error('the floors raised in the spaces held are not written')
      }
    }
    const row = (await rowNow(space, found))?.feeds
    const read = new Map(row)
    // Every space was cleared, or this one retired, while the row was read: what it held is not held open.
    if (born === generation && !retired.has(space)) touched(space, read)
    return { floors: read, row }
  }

  /** Runs `step` after every earlier operation and resolves whether it committed; a failure is said once, as `what` names it, and is no failure of the caller's. */
  const committed = (step: (found: IDBDatabase) => Promise<unknown>, what: 'written' | 'removed' = 'written'): Promise<boolean> => {
    return run<boolean>(async (found) => { await step(found); return true })
      .catch((error: unknown) => {
        if (error !== UNOPENED) trouble(what)
        return false
      })
  }

  /**
   * Takes the floors `row` holds into `floors`, each at the higher index: what a read answers is then never below the row as it was read, and a floor this page raised is never lowered by an older row. The row's floors go first,
   * the floors only this page holds (the row lacks them, or holds a lower index) after them, so what is let go of past the feeds a space keeps is the row's oldest and a floor no write committed is let go of last, as `changes.write` does.
   */
  const takeIn = (floors: Map<string, bigint>, row: ReadonlyMap<string, bigint>): void => {
    const merged = new Map(row)
    for (const [feed, index] of floors) {
      const saved = merged.get(feed)
      if (saved !== undefined && saved >= index) continue
      merged.delete(feed)
      merged.set(feed, index)
    }
    while (merged.size > MAX_FEEDS_PER_SPACE) merged.delete(merged.keys().next().value as string)
    floors.clear()
    for (const [feed, index] of merged) floors.set(feed, index)
  }

  /**
   * Writes `snapshot` as the row of `space`, with the floors any other page of the origin wrote for it kept at the higher index, and lets go of what the write puts past the bound. When `held` is the floors
   * of the space held open, the row the write leaves is taken into them in the same transaction. Rejects when the transaction does not commit.
   */
  const store = async (found: IDBDatabase, space: string, snapshot: ReadonlyMap<string, bigint>, held?: Map<string, bigint>): Promise<void> => {
    const done = await transact(found, bounds, async (changes) => await changes.write(space, snapshot), space)
    if (held !== undefined && open.get(space) === held) takeIn(held, done.result)
    dropFromOpen(done.dropped)
    announce(done.dropped, done.held)
  }

  /** Writes `floors` as the row of `space`. A failure is said once and loses these floors only, unless `held` is the floors of the space held open: they stay in memory, and the space is held open until a write commits. */
  const write = (space: string, floors: ReadonlyMap<string, bigint>, held?: Map<string, bigint>): void => {
    const snapshot = new Map(floors)
    const born = generation
    const mark = ++writes
    if (held !== undefined) unwritten.set(space, mark)
    void committed(async (found) => {
      if (retired.has(space) || born !== generation) {
        // Nothing is written for a space retired, or for a generation cleared, since the raise; what was marked for it is let go of.
        if (unwritten.get(space) === mark) unwritten.delete(space)
        if (held !== undefined && retired.has(space) && open.get(space) === held) open.delete(space)
        return
      }
      await store(found, space, snapshot, held)
      if (unwritten.get(space) === mark) unwritten.delete(space)
    })
  }

  /** Writes the floors of each space held open whose latest raise no write committed, until one does not commit: for the read that finds as many spaces unwritten as are held. */
  const writeAgain = async (found: IDBDatabase): Promise<void> => {
    for (const [space, mark] of [...unwritten]) {
      // A space retired since its floors were marked has nothing written for it, and the floors held for it are let go of.
      if (retired.has(space)) {
        if (unwritten.get(space) === mark) unwritten.delete(space)
        open.delete(space)
        continue
      }
      const held = open.get(space)
      if (held !== undefined) {
        try {
          await store(found, space, new Map(held), held)
        } catch {
          return
        }
      }
      if (unwritten.get(space) === mark) unwritten.delete(space)
    }
  }

  /**
   * The floor of a record whose step failed (the database did not open, or the row could not be read): kept in memory with the floors raised for the space, marked unwritten, and written with them, so a read never
   * answers below it. Nothing is kept for a retired space, or past as many spaces as are held with floors no write holds: that floor is lost, as a read of such a space is unavailable.
   */
  const keepUnread = (space: string, dead: () => boolean, feed: string, index: bigint): void => {
    if (dead()) return
    const held = open.get(space)
    if (held === undefined && unwritten.size >= MAX_UNWRITTEN_SPACES) {
      if (!saidLost) {
        saidLost = true
        options.log?.(`swarm feed floors: a floor raised in a space not held open was let go of, because the floors raised in ${String(unwritten.size)} spaces, as many as are held, are not written yet; a feed that was followed in such a space can be read from an older update than it was`)
      }
      return
    }
    raise(space, held ?? new Map(), feed, index)
  }

  /** Raises the floor of `feed` in `space` to `index`, when it is higher, and writes the row. */
  const raise = (space: string, floors: Map<string, bigint>, feed: string, index: bigint): void => {
    const current = floors.get(feed)
    if (current !== undefined && index <= current) return
    floors.delete(feed)
    floors.set(feed, index)
    while (floors.size > MAX_FEEDS_PER_SPACE) floors.delete(floors.keys().next().value as string)
    touched(space, floors)
    write(space, floors, floors)
  }

  return {
    of: (space) => {
      const born = generation
      const dead = (): boolean => retired.has(space) || born !== generation
      return {
        highest: (owner, topic) => {
          if (dead()) return undefined
          const feed = `${owner}/${topic}`
          return run<bigint | undefined>(async (found) => {
            if (dead()) return undefined
            const { floors, row } = await floorsOf(space, found)
            if (dead()) return undefined
            const held = floors.get(feed)
            const saved = row?.get(feed)
            return held === undefined || (saved !== undefined && saved > held) ? saved : held
          })
            .catch(() => { throw new ResolutionError('unavailable', 'the floors of the feeds this site followed cannot be read, and a feed is not read without its floor') })
        },
        record: (owner, topic, index) => {
          if (dead()) return
          const feed = `${owner}/${topic}`
          const floors = open.get(space)
          if (floors !== undefined) { raise(space, floors, feed, index); return }
          // The space was let go of from memory since it was read: its row is read and the floor raised in one step, so a write that fails leaves the floor in memory, as a held space's does. A step that fails (the database does not open, the row cannot be read) keeps the floor in memory as well.
          void run(async (found) => {
            if (dead()) return
            const floors = open.get(space) ?? (await floorsOf(space, found)).floors
            // The browser retired the space, or cleared every space, while the row was read: nothing is held or written for it.
            if (!dead()) raise(space, floors, feed, index)
          }).catch(() => { keepUnread(space, dead, feed, index) })
        }
      }
    },
    forget: (spaces) => {
      const gone = [...new Set(spaces)].filter((space) => space !== '')
      for (const space of gone) {
        open.delete(space)
        unwritten.delete(space)
        retired.delete(space)
        retired.add(space)
        while (retired.size > MAX_RETIRED_SPACES) retired.delete(retired.keys().next().value as string)
      }
      removeLegacySpaces(legacy, gone)
      if (gone.length === 0) return Promise.resolve(true)
      return committed(async (found) => { await transact(found, bounds, async (changes) => { await changes.remove(gone) }) }, 'removed')
    },
    forgetAll: () => {
      // At once, so nothing a store of an earlier generation holds can write a row back, and no old key is taken in after the clearing.
      generation++
      open.clear()
      unwritten.clear()
      removeLegacyFloors(legacy)
      return committed(async (found) => { await transact(found, bounds, async (changes) => { changes.clear() }) }, 'removed')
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
