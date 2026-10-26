// Which calls through the standards router are waiting now, for the toolbar's status line and the integration's
// page. A wait the router does not see (the verifier host's own) is recorded from outside.

import { USE_LIMITS } from '../../contracts/index.js'
import type { Principal } from '../../broker/policy/principal.js'

export interface TrackedCallInfo {
  readonly caller: Principal
  /** Whom the whole chain serves ("the load of bisq.eth"). */
  readonly onBehalfOf?: string
  readonly code: string
  /** The module's wait words, which complete "Asking ...". */
  readonly waitWords: string
}

export interface TrackedCall extends TrackedCallInfo {
  readonly id: number
  readonly startedAt: number
}

/** The entry of one wait. `end` is safe to call twice. */
export interface CallTicket {
  readonly id: number
  end (): void
}

export interface CallTracker {
  /** A call the router is routing: its ticket is ended by the router when the call settles or is abandoned. */
  start (info: TrackedCallInfo): CallTicket
  /** A wait reported from outside the router; dropped on its own once no call could still be waiting. */
  recordExternal (info: TrackedCallInfo): CallTicket
  list (): readonly TrackedCall[]
  /** Calls `listener` after every change to the list; returns the function that stops it. */
  onChange (listener: () => void): () => void
}

interface Held {
  readonly entry: TrackedCall
  readonly external: boolean
}

export function createCallTracker ({ now }: { readonly now: () => number }): CallTracker {
  const held = new Map<number, Held>()
  const listeners = new Set<() => void>()
  let nextId = 1

  function changed (): void {
    for (const listener of [...listeners]) {
      try { listener() } catch { /* one broken listener must not keep the others from hearing */ }
    }
  }

  function open (info: TrackedCallInfo, external: boolean): CallTicket {
    expire()
    const id = nextId++
    const entry: TrackedCall = {
      id,
      caller: info.caller,
      ...(info.onBehalfOf === undefined ? {} : { onBehalfOf: info.onBehalfOf }),
      code: info.code,
      waitWords: info.waitWords,
      startedAt: now()
    }
    held.set(id, { entry, external })
    changed()
    return { id, end () { if (held.delete(id)) changed() } }
  }

  /** An external wait older than the longest call can no longer be a wait; its host never ended it. */
  function expire (): void {
    const oldest = now() - USE_LIMITS.maxCallMs
    let any = false
    for (const [id, { entry, external }] of held) {
      if (external && entry.startedAt < oldest) { held.delete(id); any = true }
    }
    if (any) changed()
  }

  return {
    start: (info) => open(info, false),
    recordExternal: (info) => open(info, true),
    list () {
      expire()
      return [...held.values()].map(({ entry }) => entry)
    },
    onChange (listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    }
  }
}
