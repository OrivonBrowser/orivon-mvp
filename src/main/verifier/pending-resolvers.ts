// The name resolvers this build lists that the profile's record does not say were added: not tried yet, under way, refused, or given up. Until a resolver's row is
// in the registry its namespace has no group, and a name under it would fall to the group of every other name, whose engine row looks it up in DNS: a lookup asked of the
// computer's resolver. The name router (`name-router-feed.ts`) therefore closes each of these namespaces, so a name under it opens nowhere until the resolver's row arrives. While a resolver is `installing` the name
// waits for it, within the deadline of the load or call that asked (`NameRow.waits`, held by the verifier host), and is answered by the resolver once it is added; under any other state it is refused at once. A resolver
// given up keeps its namespace closed, and only an added one the person removed hands it to DNS, or the person's own placing of the engine row above the resolver's row. Each is
// told with its state and its reason, which the page of a name under the namespace and the row in Name resolution say. Written by the install subsystem as the pre-install passes end,
// read by the router's feed and by the Integrations page. No Electron.

/**
 * Where a listed name resolver stands: being added, refused (tried again), given up (tried again at each start), not tried in a private window, which adds nothing, or said to be added by a
 * record while a file of the registry cannot be used (`unreadable`: nothing to try, it counts as added again once the file can).
 */
export type PendingState = 'installing' | 'refused' | 'given-up' | 'private' | 'unreadable'

/** One listed name resolver that is not added, for one namespace it declares. */
export interface PendingPacket {
  /** The namespace, in namespace form (`.eth`, lower case); never `*`. */
  readonly namespace: string
  /** The origin the build lists the resolver under: what the person's Try again names. */
  readonly origin: string
  readonly state: PendingState
  /** Why it is not added, in words that follow "not added (" and end it: made from the record's last outcome by the install subsystem, so it is a code the browser wrote and never a record's own text. */
  readonly reason: string
  /** The person placed the engine row above the resolver's row in Name resolution, so the namespace is open to the engine path. */
  readonly engineFirst?: true
}

export interface PendingResolvers {
  /** The namespaces, in namespace form (`.eth`, lower case); never `*`. */
  readonly list: () => readonly string[]
  /** Each resolver not added, one for each namespace it declares, sorted by namespace and origin. */
  readonly packets: () => readonly PendingPacket[]
  /** Whether a list was ever set: before the first, `packets` is empty because nothing was said, not because every resolver was added. */
  readonly listed: () => boolean
  /** Replaces the list; the listeners are told when it differs. */
  readonly set: (packets: readonly PendingPacket[]) => void
  readonly onChange: (listener: () => void) => () => void
}

export function createPendingResolvers (): PendingResolvers {
  let current: readonly PendingPacket[] = []
  let told = false
  const listeners = new Set<() => void>()
  return {
    list: () => [...new Set(current.map(({ namespace }) => namespace))],
    packets: () => current,
    listed: () => told,
    set: (packets) => {
      told = true
      const kept = new Map<string, PendingPacket>()
      for (const packet of packets) {
        const namespace = packet.namespace.toLowerCase()
        kept.set(`${namespace}\n${packet.origin}`, { ...packet, namespace })
      }
      const next = [...kept.values()].sort((a, b) => a.namespace < b.namespace ? -1 : a.namespace > b.namespace ? 1 : a.origin < b.origin ? -1 : a.origin > b.origin ? 1 : 0)
      if (JSON.stringify(next) === JSON.stringify(current)) return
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

/** The id of the row the Name resolution page shows for a listed resolver that is not added. */
export const pendingPacketRowId = (origin: string): string => `pending-resolver:${origin}`
