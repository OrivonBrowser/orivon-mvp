// The IndexedDB the Swarm reader's feed floors live in, with every change made as one transaction that also reads and writes the counts the bounds are judged by. The reader's page and the node's page
// share one origin, so they share this database: a count or a clock kept in a page's memory would let each hold up to the bound beside the other, so both are rows of the database, read and
// written inside the transaction that changes the rows. One row for each space holds that space's floors, the moment it was written (`at`, a logical clock read inside the transaction, newest the highest)
// and the room left in it (`room`), so the oldest row and the fullest row are each the first of an index.
import { finished, request } from './kept-chunks.js'

export const SPACES = 'spaces'
const META = 'meta'
const HELD = 'held'
/** The feeds remembered for one space: a site follows a few. */
export const MAX_FEEDS_PER_SPACE = 256
const INDEX = /^\d{1,20}$/

/** The bounds on what the rows hold. */
export interface Bounds {
  readonly spaces: number
  readonly floors: number
}

/** What the rows hold, and the logical clock the next row is written at. */
export interface Held {
  spaces: number
  floors: number
  clock: number
}

/** One space's row: its floors, oldest first. */
export interface Row {
  readonly feeds: Map<string, bigint>
  readonly at: number
}

/** What a transaction let go of past the bounds: whole rows (their spaces), floors taken from the fullest rows, and the floors lost in all. */
export interface Dropped {
  readonly spaces: string[]
  readonly feeds: Array<readonly [string, string]>
  floors: number
}

/** A row, when the value is what this store writes; a row holds at most `MAX_FEEDS_PER_SPACE` floors. */
export function rowOf (value: unknown): Row | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const { feeds, at } = value as { feeds?: unknown, at?: unknown }
  if (typeof feeds !== 'object' || feeds === null || typeof at !== 'number') return undefined
  const held = new Map<string, bigint>()
  for (const [feed, index] of Object.entries(feeds)) if (typeof index === 'string' && INDEX.test(index) && held.size < MAX_FEEDS_PER_SPACE) held.set(feed, BigInt(index))
  return { feeds: held, at }
}

const valueOf = (feeds: ReadonlyMap<string, bigint>, at: number): unknown => ({
  feeds: Object.fromEntries([...feeds].map(([feed, index]) => [feed, index.toString()])),
  at,
  room: MAX_FEEDS_PER_SPACE - feeds.size
})

const heldOf = (value: unknown): Held | undefined => {
  if (typeof value !== 'object' || value === null) return undefined
  const { spaces, floors, clock } = value as Partial<Record<keyof Held, unknown>>
  return [spaces, floors, clock].every((each) => typeof each === 'number' && Number.isSafeInteger(each) && each >= 0) ? { spaces: spaces as number, floors: floors as number, clock: clock as number } : undefined
}

/** Whether `database` has the stores and indexes this store reads by; undefined when the browser failed while it was looked at (a full quota, a connection that is closing), which says nothing of its shape. */
function shaped (database: IDBDatabase): boolean | undefined {
  try {
    if (!database.objectStoreNames.contains(SPACES) || !database.objectStoreNames.contains(META)) return false
    const indexes = database.transaction(SPACES, 'readonly').objectStore(SPACES).indexNames
    return indexes.contains('at') && indexes.contains('room')
  } catch {
    return undefined
  }
}

/**
 * The database, made as this store shapes it: one that exists without its stores or indexes (made by anything else) is deleted and made again, and only one that is found so. A database that could not be looked at,
 * opened, or deleted is left as it is and none is returned, so a failure of the browser never costs the floors in it. One at a higher version than this store reads (a newer build made it, and this one runs after a
 * downgrade) is left as it is, with its floors, never deleted to make room for this build's: `newer` is called once, and none is returned, so every feed read ends as unavailable until a build that reads it runs.
 */
export function connect (factory: IDBFactory, name: string, remake = true, newer: () => void = () => undefined): Promise<IDBDatabase | undefined> {
  return new Promise<IDBDatabase | undefined>((resolve) => {
    try {
      const opening = factory.open(name, 1)
      opening.onupgradeneeded = () => {
        const rows = opening.result.createObjectStore(SPACES)
        rows.createIndex('at', 'at')
        rows.createIndex('room', ['room', 'at'])
        opening.result.createObjectStore(META)
      }
      opening.onsuccess = () => {
        const database = opening.result
        const found = shaped(database)
        if (found === true) { resolve(database); return }
        database.close()
        if (found === undefined || !remake) { resolve(undefined); return }
        const deleting = factory.deleteDatabase(name)
        deleting.onsuccess = () => { void connect(factory, name, false, newer).then(resolve) }
        deleting.onerror = () => { resolve(undefined) }
        deleting.onblocked = () => { resolve(undefined) }
      }
      opening.onerror = () => {
        if (opening.error?.name === 'VersionError') newer()
        resolve(undefined)
      }
      opening.onblocked = () => { resolve(undefined) }
    } catch {
      resolve(undefined)
    }
  })
}

/** The first row of `index` whose space is not `skip`, with its key. */
function firstOf (index: IDBIndex, skip: string | undefined): Promise<{ readonly space: string, readonly value: unknown } | undefined> {
  return new Promise((resolve, reject) => {
    const cursor = index.openCursor()
    cursor.onerror = () => { reject(cursor.error ?? new Error('the feed floors could not be read')) }
    cursor.onsuccess = () => {
      const at = cursor.result
      if (at === null) { resolve(undefined); return }
      if (at.primaryKey === skip) { at.continue(); return }
      resolve({ space: String(at.primaryKey), value: at.value })
    }
  })
}

/** Counts the rows and floors, removes a row that is not one, and finds the newest clock: for a database that holds no counts yet. */
async function recount (store: IDBObjectStore): Promise<Held> {
  const held: Held = { spaces: 0, floors: 0, clock: 0 }
  await new Promise<void>((resolve, reject) => {
    const cursor = store.openCursor()
    cursor.onerror = () => { reject(cursor.error ?? new Error('the feed floors could not be counted')) }
    cursor.onsuccess = () => {
      const at = cursor.result
      if (at === null) { resolve(); return }
      const row = rowOf(at.value)
      if (row === undefined) at.delete()
      else { held.spaces++; held.floors += row.feeds.size; held.clock = Math.max(held.clock, row.at) }
      at.continue()
    }
  })
  return held
}

/** What a step of one transaction may do to the rows. */
export interface Changes {
  /** The counts, as the transaction read them and as its changes leave them. */
  readonly held: Held
  readonly read: (space: string) => Promise<Row | undefined>
  /**
   * Writes `incoming` into the row of `space`: each floor at the higher of the index it has and the one given, the row written now when any floor was raised, and the oldest floors of a full row let go. Resolves the
   * floors the row holds then, so a page that holds the space's floors in memory takes in the higher floors another page wrote.
   */
  readonly write: (space: string, incoming: ReadonlyMap<string, bigint>) => Promise<ReadonlyMap<string, bigint>>
  readonly remove: (spaces: readonly string[]) => Promise<void>
  readonly clear: () => void
}

/**
 * Lets go of what is past the bounds: whole rows, the one written longest ago first, while there are more spaces than `bounds.spaces`, and then, while there are more floors than `bounds.floors`, the oldest floor of the
 * fullest row, the row written longest ago first among equals, so no row loses a floor while a fuller one holds more. The row of `keep`, just written, is never let go of whole.
 */
async function trim (store: IDBObjectStore, held: Held, bounds: Bounds, keep: string | undefined, dropped: Dropped): Promise<void> {
  while (held.spaces > bounds.spaces) {
    const oldest = await firstOf(store.index('at'), keep)
    if (oldest === undefined) break
    const size = rowOf(oldest.value)?.feeds.size ?? 0
    store.delete(oldest.space)
    held.spaces--
    held.floors -= size
    dropped.spaces.push(oldest.space)
    dropped.floors += size
  }
  while (held.floors > bounds.floors) {
    const fullest = await firstOf(store.index('room'), undefined)
    const row = fullest === undefined ? undefined : rowOf(fullest.value)
    const feed = row?.feeds.keys().next().value
    if (fullest === undefined || row === undefined || feed === undefined) break
    row.feeds.delete(feed)
    held.floors--
    dropped.floors++
    if (row.feeds.size === 0) {
      store.delete(fullest.space)
      held.spaces--
      dropped.spaces.push(fullest.space)
    } else {
      store.put(valueOf(row.feeds, row.at), fullest.space)
      dropped.feeds.push([fullest.space, feed])
    }
  }
}

/**
 * Runs `step` in one read-write transaction that holds the rows and the counts, writes the counts back and trims what is past `bounds` before it commits, and resolves once the transaction has committed.
 * A step that throws aborts the transaction, so a count is never written for rows that were not.
 */
export async function transact<T> (database: IDBDatabase, bounds: Bounds, step: (changes: Changes) => Promise<T>, keep?: string): Promise<{ readonly result: T, readonly held: Held, readonly dropped: Dropped }> {
  const transaction = database.transaction([SPACES, META], 'readwrite')
  const done = finished(transaction)
  // A transaction that aborts while a step waits is not an unhandled failure: the step's own wait ends with the error, and `done` is awaited below.
  done.catch(() => undefined)
  const store = transaction.objectStore(SPACES)
  const dropped: Dropped = { spaces: [], feeds: [], floors: 0 }
  try {
    const held = heldOf(await request(transaction.objectStore(META).get(HELD))) ?? await recount(store)
    const changes: Changes = {
      held,
      read: async (space) => rowOf(await request(store.get(space))),
      write: async (space, incoming) => {
        const before = rowOf(await request(store.get(space)))
        const merged = new Map(before?.feeds)
        let raised = false
        for (const [feed, index] of incoming) {
          const current = merged.get(feed)
          if (current === undefined || index > current) { merged.delete(feed); merged.set(feed, index); raised = true }
        }
        // A row that no floor of `incoming` raises is not written again, and so is not made the newest.
        if (before !== undefined && !raised) return before.feeds
        while (merged.size > MAX_FEEDS_PER_SPACE) merged.delete(merged.keys().next().value as string)
        store.put(valueOf(merged, ++held.clock), space)
        if (before === undefined) held.spaces++
        held.floors += merged.size - (before?.feeds.size ?? 0)
        return merged
      },
      remove: async (spaces) => {
        const rows = await Promise.all(spaces.map(async (space) => rowOf(await request(store.get(space)))))
        spaces.forEach((space, at) => {
          const row = rows[at]
          if (row === undefined) return
          store.delete(space)
          held.spaces--
          held.floors -= row.feeds.size
        })
      },
      clear: () => {
        store.clear()
        held.spaces = 0
        held.floors = 0
      }
    }
    const result = await step(changes)
    await trim(store, held, bounds, keep, dropped)
    transaction.objectStore(META).put({ ...held }, HELD)
    await done
    return { result, held, dropped }
  } catch (error) {
    try {
      transaction.abort()
    } catch {
      // A transaction that has finished cannot be aborted.
    }
    await done.catch(() => undefined)
    throw error
  }
}
