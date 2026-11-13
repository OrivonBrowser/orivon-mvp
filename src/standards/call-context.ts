// What travels with a call that one integration makes on another's behalf:
// who is calling, whom the whole chain serves, how deep it is and when it
// must be over. A nested call gets what is left of its caller's deadline,
// less a margin for the answer to travel back.

import { USE_LIMITS } from '../contracts/index.js'
import type { Principal } from '../broker/policy/principal.js'

/** The deepest a chain of calls may go, the page's own call being the first. */
export const MAX_CALL_DEPTH = 4
/** What a nested call leaves its caller for the return trip, in milliseconds. */
export const HOP_MARGIN_MS = 250

/** The page that made a call, as the transport knows it: the tab's contents and whether the page is still on `origin`. Only the browser's own providers are handed it; a nested call has none. */
export interface CallingPage {
  readonly contents: () => unknown
  readonly stillOn: (origin: string) => boolean
}

/**
 * The lane a call serves, when it is the one a person waits on: the load of a page they asked to open. Main sets it for its own calls and never
 * says it to an integration. A call with no lane is any other, which is the lane every call had before there was one.
 */
export type CallLane = 'page'

export interface CallContext {
  readonly caller: Principal
  /** Whom the chain serves ("the load of bisq.eth"), kept for the status line and the integration's page. */
  readonly onBehalfOf?: string
  /** The web contents of the page that started the chain, when a page did: the tab whose tunnel choice the chain's reads follow. */
  readonly sender?: number
  /** Set by main for work no tab caused and the person is asked about on the wallet's own page: a payment leg that runs after its tab closed. Never inherited by a nested call. */
  readonly background?: true
  /** 1 for a call a page made, one more for each call made inside it. */
  readonly depth: number
  /** Milliseconds since the epoch at which the call must have answered. */
  readonly deadlineAt: number
  /** Set on the first call of a chain a page made. */
  readonly page?: CallingPage
  /** Set on a chain that serves a page the person asked to open, and carried by each call made inside it. */
  readonly lane?: CallLane
}

export type NestedCall =
  | { readonly ok: true, readonly context: CallContext }
  | { readonly ok: false, readonly code: 'limit' | 'timeout' }

/** The context of a call a page made at `now`, with `deadlineMs` (never above `USE_LIMITS.maxCallMs`) to answer. */
export function topLevel (caller: Principal, now: number, deadlineMs: number, onBehalfOf?: string, sender?: number, background?: true, lane?: CallLane): CallContext {
  const allowed = Math.min(deadlineMs, USE_LIMITS.maxCallMs)
  return { caller, ...(onBehalfOf === undefined ? {} : { onBehalfOf }), ...(sender === undefined ? {} : { sender }), ...(background === undefined ? {} : { background }), ...(lane === undefined ? {} : { lane }), depth: 1, deadlineAt: now + allowed }
}

/**
 * The context of a call `caller` makes inside `parent`: one level deeper,
 * serving the same party, with the parent's deadline less `hopMarginMs`.
 * Refused as `'limit'` past `MAX_CALL_DEPTH` and as `'timeout'` when no time is left.
 */
export function nested (parent: CallContext, caller: Principal, now: number, hopMarginMs: number = HOP_MARGIN_MS): NestedCall {
  if (parent.depth + 1 > MAX_CALL_DEPTH) return { ok: false, code: 'limit' }
  const deadlineAt = parent.deadlineAt - hopMarginMs
  if (deadlineAt <= now) return { ok: false, code: 'timeout' }
  return {
    ok: true,
    context: {
      caller,
      ...(parent.onBehalfOf === undefined ? {} : { onBehalfOf: parent.onBehalfOf }),
      ...(parent.sender === undefined ? {} : { sender: parent.sender }),
      ...(parent.lane === undefined ? {} : { lane: parent.lane }),
      depth: parent.depth + 1,
      deadlineAt
    }
  }
}
