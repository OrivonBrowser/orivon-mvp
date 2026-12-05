// The namespaces of the name resolvers this build lists that the profile's record does not say were added: not tried yet, under way, refused, or given up. Until a resolver's row is
// in the registry its namespace has no group, and a name under it would fall to the group of every other name, whose engine row looks it up in DNS: a `.eth` lookup asked of the
// computer's resolver. The name router (`name-router-feed.ts`) therefore closes each of these namespaces, so a name under it opens nowhere until the resolver's row arrives; a resolver
// given up keeps its namespace closed, and only an added one the person removed hands it to DNS. Written by the install subsystem as the pre-install passes end, read by the router's
// feed. No Electron.

export interface PendingResolvers {
  /** The namespaces, in namespace form (`.eth`, lower case); never `*`. */
  readonly list: () => readonly string[]
  /** Replaces the list; the listeners are told when it differs. */
  readonly set: (namespaces: readonly string[]) => void
  readonly onChange: (listener: () => void) => () => void
}

export function createPendingResolvers (): PendingResolvers {
  let current: readonly string[] = []
  const listeners = new Set<() => void>()
  return {
    list: () => current,
    set: (namespaces) => {
      const next = [...new Set(namespaces.map((namespace) => namespace.toLowerCase()))].sort()
      if (next.join(' ') === current.join(' ')) return
      current = next
      for (const listener of [...listeners]) listener()
    },
    onChange: (listener) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    }
  }
}

/** The one list of the running browser. */
export const PENDING_RESOLVERS: PendingResolvers = createPendingResolvers()

/** The id of the closed row a pending namespace's group holds. */
export const pendingRowId = (namespace: string): string => `pending:${namespace}`
