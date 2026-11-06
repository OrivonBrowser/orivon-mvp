// How each connection is doing, from the calls made through it: connected until a call fails, then what the person needs to know (sign in again,
// the plan or balance is spent, or failing with the reason), connected again at the next answer. In memory: a restart starts every connection as
// connected, and the call record keeps the history. A call the person or the model ended, or a request that was wrong, says nothing about it.
import { FAILURE_WORDS } from './failure-kinds.js'
import type { FailureKind } from './failure-kinds.js'

export type ConnectionState = 'connected' | 'needs-sign-in' | 'usage-limit' | 'failing'

/**
 * How long a connection whose plan is spent is left alone before one call is let through to see whether it answers. It spaces the probes and says
 * nothing of when the plan resets: no reset time is read from a usage-limit code or guessed.
 */
export const USAGE_PROBE_MS = 10 * 60_000

/** A connection that is not simply connected. */
export interface ConnectionCondition {
  readonly state: Exclude<ConnectionState, 'connected'>
  readonly reason: FailureKind
  /** The words the person is told, never a vendor's own. */
  readonly words: string
  /** When the first failure of this run of failures came (milliseconds since the epoch). */
  readonly since: number
  /** Failures in a row. */
  readonly strikes: number
  /** For a usage limit: when the next call is let through. */
  readonly probeAt?: number
}

export interface ModelHealth {
  answered (connectionId: string): void
  failed (connectionId: string, reason: FailureKind): void
  /** Whether new calls through the connection wait: its plan is spent and the next probe is not due. */
  paused (connectionId: string): boolean
  /** Lets calls through again before the probe is due (the person asked to try again). Nothing changes for a connection that is not at its usage limit. */
  resume (connectionId: string): void
  /** The condition of a connection, or undefined when it is connected. */
  conditionOf (connectionId: string): ConnectionCondition | undefined
  /** The state of a connection: `connected` when no condition stands. */
  stateOf (connectionId: string): ConnectionState
  forget (connectionId: string): void
  /** Told whenever a condition appears, changes or clears. Returns the removal. */
  onChange (listener: () => void): () => void
}

const stateOf = (reason: FailureKind): ConnectionCondition['state'] => reason === 'auth' ? 'needs-sign-in' : reason === 'usage-limit' ? 'usage-limit' : 'failing'

export function createModelHealth (now: () => number): ModelHealth {
  const conditions = new Map<string, ConnectionCondition>()
  const listeners = new Set<() => void>()
  const changed = (): void => { for (const listener of [...listeners]) listener() }
  return {
    answered (id) {
      if (conditions.delete(id)) changed()
    },
    failed (id, reason) {
      const before = conditions.get(id)
      conditions.set(id, { state: stateOf(reason), reason, words: FAILURE_WORDS[reason], since: before?.since ?? now(), strikes: (before?.strikes ?? 0) + 1, ...(reason === 'usage-limit' ? { probeAt: now() + USAGE_PROBE_MS } : {}) })
      changed()
    },
    paused: (id) => {
      const probeAt = conditions.get(id)?.probeAt
      return probeAt !== undefined && now() < probeAt
    },
    resume (id) {
      const held = conditions.get(id)
      if (held?.state !== 'usage-limit' || held.probeAt === undefined) return
      conditions.set(id, { ...held, probeAt: now() })
      changed()
    },
    conditionOf: (id) => conditions.get(id),
    stateOf: (id) => conditions.get(id)?.state ?? 'connected',
    forget (id) {
      if (conditions.delete(id)) changed()
    },
    onChange (listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    }
  }
}
