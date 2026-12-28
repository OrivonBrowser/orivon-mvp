// The broker's half of the capabilities a manifest declares by presence alone and that carry no patterns: `trust.score`
// and `fetch`. Split out of ./broker-contracts.ts (code-guidelines.md Rule 2), which `Broker` extends them from.

import type { DestroyResource } from './handles/handle-contracts.js'

/**
 * One `orivon.fetch` read that holds a place against `LIMITS.concurrentFetches`, from the call until its body ends,
 * errors or is cancelled (a read with no body, until its head).
 */
export interface FetchSlot {
  /**
   * Files the read's open body under the `fetch` grant the read started under, so that withdrawing the grant, ending the
   * session or releasing the slot ends it: `destroy` runs exactly once, with 'revoked' when the grant was withdrawn,
   * 'sessionEnded' when the session ended and 'closed' when the slot was released. Every one of them frees the place.
   *
   * Throws 'revoked' when the grant was withdrawn before the head arrived, and 'internal' when this slot already holds a
   * body or was released: the caller's fault, never a page's. `destroy` runs with 'failed' before either throw, so a
   * body the caller already opened is never left running.
   */
  attach(destroy: DestroyResource): void
  /**
   * Runs the open that waits for the read's head under the grant the slot was acquired under, so that a grant withdrawn
   * meanwhile ends it: the call rejects 'revoked' at once and `signal` aborts, whether or not `work` notices. `abandon` is the
   * page withdrawing this one call (and the call's own budget running out): `signal` aborts and the call rejects 'closed'.
   * `work` stops what it produced when `signal` has aborted by the time it has something, since the call no longer waits for it.
   * Rejects 'revoked' for a grant already withdrawn without starting `work`, and 'internal' for a released slot.
   */
  run<T>(work: (signal: AbortSignal) => Promise<T>, abandon?: AbortSignal): Promise<T>
  /** Frees the place, and closes the attached body if there is one. Idempotent: a second call frees nothing more. */
  release(): void
}

/** `Broker['fetch']`: `orivon.fetch`'s broker half. The read itself runs in `src/main/`, which the broker never imports. */
export interface BrokerFetchMethods {
  /** Throws 'denied' without a live `fetch` grant. The reason is never given: a page cannot map the boundary by it. */
  requireFetchGrant(origin: string): void
  /** Throws 'denied' without a live `fetch` grant, and 'limit' past `LIMITS.concurrentFetches` open reads of this origin. */
  acquire(origin: string): FetchSlot
}

export interface BrokerPresenceGrants {
  /** ADR-0058, `orivon.trust`'s broker half: only the grant check. The lookup runs in `src/main/`, which the broker never imports. */
  readonly trust: { requireScoreGrant(origin: string): void }
  /** `BrokerFetchMethods`: the grant check, and the count of reads open at once. */
  readonly fetch: BrokerFetchMethods
}
