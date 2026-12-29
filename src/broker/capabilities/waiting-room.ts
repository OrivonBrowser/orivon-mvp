// What one origin's listeners may hold together of connections nobody has
// claimed yet. Each listener bounds its own queue (../adapters/accept-queue.ts);
// without this, an app with many listeners would hold that many queues of idle
// sockets in the main process, outside every count of the handle table.

import { LIMITS } from '../../contracts/index.js'
import type { HandleTable } from '../handles/handles.js'
import type { WaitingConnections } from '../listen-contracts.js'

export interface WaitingRoom {
  /** Bounds `waiting` with everything else `key` holds. The answer forgets the listener, for when it closes. */
  readonly add: (key: string, waiting: WaitingConnections) => () => void
}

/**
 * Open sockets and waiting connections of one origin stay within
 * `LIMITS.concurrentSockets` in all: a lone listener, itself one of them, can
 * fill its whole queue. The platform's ceiling and not the origin's own
 * allowance, which says what the app may have OPEN: `acquireDerived` holds it
 * to that when it claims one.
 */
export function createWaitingRoom (handleTable: Pick<HandleTable, 'counts'>): WaitingRoom {
  const listeners = new Map<string, Set<WaitingConnections>>()
  return {
    add (key, waiting) {
      const own = listeners.get(key) ?? new Set()
      listeners.set(key, own.add(waiting))
      waiting.boundBy(() => {
        let held = handleTable.counts(key).sockets
        for (const each of own) held += each.count()
        return held < LIMITS.concurrentSockets
      })
      return () => {
        own.delete(waiting)
        if (own.size === 0 && listeners.get(key) === own) listeners.delete(key)
      }
    }
  }
}
