// The feed indexes the Swarm reader kept in its page's `localStorage` before it kept them in IndexedDB: a key `feed-indexes/<space>` for each space, a list of the spaces that hold one, and, before spaces had keys
// of their own, one key every space shared. `feed-indexes.ts` takes them into its store once and then calls `remove`, so a floor is never lost to the move; nothing here throws.

/** The part of a page's `localStorage` the old indexes used. */
export type IndexStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'>

/** The one key every space shared: it names feeds no retirement could reach. */
const SHARED_KEY = 'feed-indexes'
const SPACE_PREFIX = `${SHARED_KEY}/`
/** The list of the spaces that hold a key, the one written longest ago first. */
const SPACES_KEY = `${SHARED_KEY}-spaces`

const attempt = (action: () => void): void => {
  try {
    action()
  } catch {
    // Storage that refuses a removal holds what it held; the next run reads it again.
  }
}

/** The spaces `storage` lists as holding a key, the one written longest ago first, and any space that holds a key and is not listed ahead of them. */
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

/** The feeds one old key holds: a value that is not an index is ignored. */
function feedsOf (storage: IndexStorage, space: string): Map<string, bigint> {
  const feeds = new Map<string, bigint>()
  try {
    const parsed: unknown = JSON.parse(storage.getItem(`${SPACE_PREFIX}${space}`) ?? '{}')
    if (typeof parsed === 'object' && parsed !== null) {
      for (const [each, value] of Object.entries(parsed)) if (typeof value === 'string' && /^\d{1,20}$/.test(value)) feeds.set(each, BigInt(value))
    }
  } catch {
    // Unreadable storage holds nothing.
  }
  return feeds
}

/** What the old store held, the space written longest ago first, and the means to remove it once it is in the new one. */
export interface LegacyFloors {
  readonly spaces: ReadonlyArray<{ readonly space: string, readonly feeds: ReadonlyMap<string, bigint> }>
  readonly remove: () => void
}

export function readLegacyFloors (storage: IndexStorage): LegacyFloors {
  const spaces = heldSpaces(storage).map((space) => ({ space, feeds: feedsOf(storage, space) })).filter((held) => held.feeds.size > 0)
  return {
    spaces,
    remove: () => { removeSpaceKeys(storage) }
  }
}

/** Removes the key of every space `storage` holds one for, and the list of them. */
function removeSpaceKeys (storage: IndexStorage): void {
  for (const space of heldSpaces(storage)) attempt(() => { storage.removeItem(`${SPACE_PREFIX}${space}`) })
  attempt(() => { storage.removeItem(SPACES_KEY) })
}

/** Removes every old key, the shared one included: what the browser clears for every space leaves none to be taken in later. */
export function removeLegacyFloors (storage: IndexStorage): void {
  removeSpaceKeys(storage)
  removeSharedFloors(storage)
}

/** Removes the shared key the first stores wrote: no space owns what it names, so no retirement can reach it. */
export function removeSharedFloors (storage: IndexStorage): void {
  attempt(() => { storage.removeItem(SHARED_KEY) })
}

/** Removes the old keys of `spaces`, which the browser retired. */
export function removeLegacySpaces (storage: IndexStorage, spaces: readonly string[]): void {
  for (const space of spaces) attempt(() => { storage.removeItem(`${SPACE_PREFIX}${space}`) })
}
