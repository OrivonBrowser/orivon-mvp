// What the person is told of the move of their earlier connections into this package, kept in the page's storage until they have read it: the connections that were left off because
// they bill for each call and stood below the Claude plan.
import type { MoveNotes } from '../gui-wire.js'
import type { ConnectionStore } from './connection-store.js'
import type { KeptText } from './storage.js'

/** The name the record is kept under. */
export const MOVED_NAME = 'moved'

export interface MovedRecord {
  /** The connections left off, by id. */
  readonly off: readonly string[]
}

export interface MoveRecord {
  /** What there is to tell now. A connection the person turned on again, or removed, is no longer told. */
  readonly notes: () => MoveNotes
  /** The person has read it. */
  readonly seen: () => void
}

function read (kept: KeptText): MovedRecord {
  try {
    const { off } = JSON.parse(kept.get(MOVED_NAME) ?? '{}') as { off?: unknown }
    return { off: Array.isArray(off) ? off.filter((id): id is string => typeof id === 'string') : [] }
  } catch {
    return { off: [] }
  }
}

export function createMoveRecord ({ kept, store }: { readonly kept: KeptText, readonly store: Pick<ConnectionStore, 'get'> }): MoveRecord {
  return {
    notes: () => ({ off: read(kept).off.flatMap((id) => { const held = store.get(id); return held === undefined || held.on ? [] : [held.name] }) }),
    seen: () => { kept.remove(MOVED_NAME) }
  }
}
