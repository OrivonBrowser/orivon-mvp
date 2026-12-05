// The spaces this page has asked the node to keep something in (an add, a pin or an import), written down in the page's own storage the first time each is asked for. The node lists the pins of a space only when
// it is asked for that space, so when the browser retires every stamp at once (the person cleared cached data) these are the spaces whose pins this page can let go of. A space leaves the list when the browser
// retires it, and the whole list when it retires every one. Nothing here throws.

/** The name of the page's own storage item that holds the list. */
export const KEPT_SPACES = 'kept-spaces'
/** The most spaces listed: the oldest is let go of past it, and a pin kept in it is left to the node's own bound. */
export const MAX_KEPT_SPACES = 4096

/** Where the list is written down: the same shape as the pending forgets' storage. */
export interface SpaceList {
  /** The spaces written down; none when nothing is, or the storage cannot be read. */
  readonly read: () => readonly string[]
  /** Replaces what is written down; may throw when the storage is full or gone. */
  readonly write: (spaces: readonly string[]) => void
}

export interface KeptSpaces {
  /** `space` was asked for something to keep: written down when it is new, and never again for the same space, so a site's calls never make the page write. */
  readonly note: (space: string) => void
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
  const save = (): void => {
    try { list.write([...held]) } catch { /* A full or refused storage keeps the list for this run only. */ }
  }
  return {
    note: (space) => {
      if (held.has(space)) return
      held.add(space)
      while (held.size > MAX_KEPT_SPACES) held.delete(held.values().next().value as string)
      save()
    },
    all: () => [...held],
    release: (spaces) => {
      let changed = false
      for (const space of spaces) changed = held.delete(space) || changed
      if (changed) save()
    },
    clear: () => {
      if (held.size === 0) return
      held.clear()
      save()
    }
  }
}
