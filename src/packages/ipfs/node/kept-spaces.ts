// The spaces this page has asked the node to keep something in (an add, a pin or an import), written down in the page's own storage the first time each is asked for. The node lists the pins of a space only when
// it is asked for that space, so when the browser retires every stamp at once (the person cleared cached data) these are the spaces whose pins this page can let go of. A space leaves the list only when the
// browser retires it, and the whole list when it retires every one: never to make room, since a space let go of from the list keeps its pins past a clear. A space that cannot be listed (the list is full, or the
// storage cannot take it) is not kept in: `note` says so, and the keep is refused before the node is asked. Nothing here throws.

/** The name of the page's own storage item that holds the list. */
export const KEPT_SPACES = 'kept-spaces'
/**
 * The most spaces listed: a keep in a space past it is refused `unavailable`, and no listed space is let go of for it. It is the most spaces a clear can write down as pending (`MAX_PENDING` in `forget.ts`):
 * a longer list would be a clear this page could never take in, which leaves the browser owing it for good. It is the count main keeps for the spaces one integration may hold data under (`MAX_KEPT` in
 * `main/integration-host/forget-sender.ts`), so the page and main reach their ends at about the same point; a page that fills it refuses the keeps of other sites until a Delete or a Clear retires some.
 */
export const MAX_KEPT_SPACES = 4096

/** Where the list is written down: the same shape as the pending forgets' storage. */
export interface SpaceList {
  /** The spaces written down; none when nothing is, or the storage cannot be read. */
  readonly read: () => readonly string[]
  /** Replaces what is written down; may throw when the storage is full or gone. */
  readonly write: (spaces: readonly string[]) => void
}

export interface KeptSpaces {
  /**
   * `space` is to be asked for something to keep: written down when it is new, and never again for the same space, so a site's calls never make the page write. False, with nothing listed or let go of, when the
   * list is full or the storage could not take it: the node is then not asked, since what it kept there could not be let go of at a clear.
   */
  readonly note: (space: string) => boolean
  /** The spaces listed. */
  readonly all: () => readonly string[]
  /** The spaces the browser retired are no longer listed. */
  readonly release: (spaces: readonly string[]) => void
  /** Empties the list. */
  readonly clear: () => void
}

export function createKeptSpaces (list: SpaceList): KeptSpaces {
  const held = new Set<string>()
  try {
    for (const space of list.read()) if (typeof space === 'string' && space !== '') held.add(space)
  } catch {
    // Storage that cannot be read lists nothing: the spaces asked for from now on are.
  }
  const save = (): boolean => {
    try { list.write([...held]); return true } catch { return false }
  }
  return {
    note: (space) => {
      if (held.has(space)) return true
      if (held.size >= MAX_KEPT_SPACES) return false
      held.add(space)
      // A space not written down would outlive a clear after a restart, so it is not one the node is asked to keep in.
      if (save()) return true
      held.delete(space)
      return false
    },
    all: () => [...held],
    release: (spaces) => {
      let changed = false
      for (const space of spaces) changed = held.delete(space) || changed
      // A list that could not be rewritten still names spaces already let go of, which costs one more look at a clear and nothing else.
      if (changed) save()
    },
    clear: () => {
      if (held.size === 0) return
      held.clear()
      save()
    }
  }
}
