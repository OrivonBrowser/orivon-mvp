// The spaces this page has asked the node to keep something in (an add, a pin or an import), written down in the page's own durable storage (`durable-list.ts`) the first time each is asked for, and committed
// before the node is asked. The node lists the pins of a space only when it is asked for that space, so when the browser retires every stamp at once (the person cleared cached data) these are the spaces whose
// pins this page can let go of. A space leaves the list only when the browser retires it, and the whole list when it retires every one: never to make room, since a space let go of from the list keeps its pins
// past a clear. A space that cannot be listed (the list is full, or the storage cannot be read or take it) is not kept in: `note` says so, and the keep is refused before the node is asked. Nothing here throws.

import type { DurableList } from './durable-list.js'

/** The name of the list in the page's durable storage. */
export const KEPT_SPACES = 'kept-spaces'
/**
 * The most spaces listed: a keep in a space past it is refused `unavailable`, and no listed space is let go of for it. It is the most spaces a clear can write down as pending (`MAX_PENDING` in `forget.ts`):
 * a longer list would be a clear this page could never take in, which leaves the browser owing it for good. It is the count main keeps for the spaces one integration may hold data under (`MAX_KEPT` in
 * `main/integration-host/forget-sender.ts`), so the page and main reach their ends at about the same point; a page that fills it refuses the keeps of other sites until a Delete or a Clear retires some.
 */
export const MAX_KEPT_SPACES = 4096

/** Where the list is written down: the same shape as the pending forgets' storage. */
export type SpaceList = DurableList

export interface KeptSpaces {
  /**
   * `space` is to be asked for something to keep: written down when it is new, never again for the same space, so a site's calls never make the page write, and true only once it is committed. False, with nothing
   * listed or let go of, when the list is full or the storage could not be read or take it: the node is then not asked, since what it kept there could not be let go of at a clear.
   */
  readonly note: (space: string) => Promise<boolean>
  /** The spaces listed. */
  readonly all: () => Promise<readonly string[]>
  /** The spaces the browser retired are no longer listed. */
  readonly release: (spaces: readonly string[]) => Promise<void>
  /** Empties the list. */
  readonly clear: () => Promise<void>
}

export function createKeptSpaces (list: SpaceList): KeptSpaces {
  const held = new Set<string>()
  let loaded = false
  /** Reads the list once it can be read: a list that could not be read is not taken for an empty one, so nothing is written over it and no keep is made beside it. */
  const load = async (): Promise<boolean> => {
    if (loaded) return true
    try {
      for (const space of await list.read()) if (typeof space === 'string' && space !== '') held.add(space)
      loaded = true
    } catch {
      // The next call reads again.
    }
    return loaded
  }
  const save = async (): Promise<boolean> => {
    try { await list.write([...held]); return true } catch { return false }
  }
  /** Each call runs after the one before it finishes, so a space counts as listed only once it is committed, and two writes never cross. */
  let turn: Promise<unknown> = Promise.resolve()
  const serial = <T>(step: () => Promise<T>): Promise<T> => {
    const next = turn.then(step)
    turn = next.then(() => undefined, () => undefined)
    return next
  }
  return {
    note: async (space) => await serial(async () => {
      if (!await load()) return false
      if (held.has(space)) return true
      if (held.size >= MAX_KEPT_SPACES) return false
      held.add(space)
      // A space not written down would outlive a clear after a restart, so it is not one the node is asked to keep in.
      if (await save()) return true
      held.delete(space)
      return false
    }),
    all: async () => await serial(async () => {
      await load()
      return [...held]
    }),
    release: async (spaces) => { await serial(async () => {
      if (!await load()) return
      let changed = false
      for (const space of spaces) changed = held.delete(space) || changed
      // A list that could not be rewritten still names spaces already let go of, which costs one more look at a clear and nothing else.
      if (changed) await save()
    }) },
    clear: async () => { await serial(async () => {
      if (!await load() || held.size === 0) return
      held.clear()
      await save()
    }) }
  }
}
