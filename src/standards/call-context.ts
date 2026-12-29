// What travels with a call that one integration makes on another's behalf:
// who is calling, whom the whole chain serves, how deep it is and when it
// must be over. A nested call gets what is left of its caller's deadline,
// less a margin for the answer to travel back. A call may have no deadline
// (`NO_DEADLINE`): the function it calls reaches an Account, and the browser
// sets no time for the person at the Account's device. `NO_DEADLINE` is the
// number `Infinity`, so every comparison and `Math.min` that holds for a
// moment holds for it, and the one thing it must never reach is a timer:
// `armDeadline` is how a timer is armed for a deadline.

import { USE_LIMITS } from '../contracts/index.js'
import type { CallRow } from '../contracts/index.js'
import type { Principal } from '../broker/policy/principal.js'

/** The deepest a chain of calls may go, the page's own call being the first. */
export const MAX_CALL_DEPTH = 4
/** What a nested call leaves its caller for the return trip, in milliseconds. */
export const HOP_MARGIN_MS = 250
/**
 * The deadline of a call the browser sets no time for. It is `Infinity`, so it is later than every moment and a nested call under it keeps its own
 * function's deadline (the earlier of the two wins); it must never be subtracted into a timer's delay, because a delay that is not a finite
 * number of at most 2^31 - 1 milliseconds fires at once.
 */
export const NO_DEADLINE = Number.POSITIVE_INFINITY

/** Whether the browser sets a time for the call whose deadline is `deadlineAt`. */
export const hasDeadline = (deadlineAt: number): boolean => deadlineAt !== NO_DEADLINE

/**
 * Runs `fire` after `ms` and returns the timer; for `Infinity` (what `NO_DEADLINE` less the time now is) arms nothing and returns undefined, which
 * `clearTimeout` takes as it takes a timer already cleared. Every timer a deadline feeds is armed here, so that none is ever armed for a call that has
 * no deadline, and none is armed with a delay that a timer would read as zero.
 */
export function armIn (ms: number, fire: () => void, setTimer: (fire: () => void, ms: number) => ReturnType<typeof setTimeout> = setTimeout): ReturnType<typeof setTimeout> | undefined {
  return ms === Number.POSITIVE_INFINITY ? undefined : setTimer(fire, Math.max(0, ms))
}

/** `armIn` the time from `now` to `deadlineAt`. */
export function armDeadline (deadlineAt: number, now: number, fire: () => void, setTimer?: (fire: () => void, ms: number) => ReturnType<typeof setTimeout>): ReturnType<typeof setTimeout> | undefined {
  return armIn(hasDeadline(deadlineAt) ? deadlineAt - now : Number.POSITIVE_INFINITY, fire, setTimer)
}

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

/** The tunnel a website's profile is on, by the name the route state gives it: the router reads only whether a call has one. */
export type CallTunnel = string

/**
 * Where the lines the providers of a chain say of what they are doing go: the step of the load (or the sheet) the chain serves. A line is plain text and, when the
 * provider knows it, how far along it is (0 to 1). Never throws.
 */
export type ChainLines = (detail: string, fraction?: number) => void

/**
 * Told the provider that answered a read made inside a chain with proof asked (`UseOptions.proof`), whether or not it proved the answer, by the id the router knows it under. Main
 * hands it to the first call of a chain that must be held to what the providers its reads went through are rated at; the router calls it and never reads it.
 */
export type ReadThrough = (provider: string) => void

/** One read the router answered, as the browser's own code may be told of it: the code asked, the provider that answered, whether proof was asked for (`UseOptions.proof`) and given. */
export interface AnsweredRead {
  readonly code: string
  readonly provider: string
  /** The `depth` of the call that was answered, which tells a read a host made itself from one made further down the chain. */
  readonly depth: number
  readonly proof: boolean
  readonly proven: boolean
}

/** What a Crypto named the signature it finished: the id its transaction goes by on the chain, and what it spends, in the Crypto's own words for a coin whose transactions have no place in line. */
export interface SignedAs {
  readonly id: string
  readonly spends?: readonly string[]
}

export interface CallContext {
  readonly caller: Principal
  /**
   * The principal that made the first call of the chain, set on every call made inside it (`nested`) and absent on the first call, whose `caller` it is. Whom the chain serves
   * is `onBehalfOf`, a line for the status; this is the principal itself, which a space the browser keeps for a site is decided by.
   */
  readonly root?: Principal
  /** Whom the chain serves ("the load of bisq.eth"), kept for the status line and the integration's page. */
  readonly onBehalfOf?: string
  /** The web contents of the page that started the chain, when a page did: the tab whose tunnel choice the chain's reads follow. */
  readonly sender?: number
  /** Set by main for work no tab caused and the person is asked about on the wallet's own page: a payment leg that runs after its tab closed. Never inherited by a nested call. */
  readonly background?: true
  /** 1 for a call a page made, one more for each call made inside it. */
  readonly depth: number
  /** Milliseconds since the epoch at which the call must have answered; `NO_DEADLINE` when the browser sets no time for it. */
  readonly deadlineAt: number
  /** Set on the first call of a chain a page made. */
  readonly page?: CallingPage
  /** Set on a chain that serves a page the person asked to open, and carried by each call made inside it. */
  readonly lane?: CallLane
  /**
   * Set on a chain that serves the load of a website whose profile is a tunnel's, and carried by each call made inside it, so every provider the chain reads through
   * can be held to that tunnel as it would be for a call the website made itself.
   */
  readonly tunnel?: CallTunnel
  /**
   * Set by main on the first call of a chain that serves a step someone watches, and carried by each call made inside it. The first call's provider says its lines to it as
   * they are; a provider answering a call made inside it says them under its own name (`nestedLines`), so the step never shows one provider's words as another's.
   */
  readonly lines?: ChainLines
  /** Set by main on the first call of a chain whose asker wants the providers its reads were answered through, and carried by each call made inside it. */
  readonly readThrough?: ReadThrough
  /** Set by main on a call to a host whose own reads the browser judges, and carried by the calls made inside it: the router tells it each call it answered, never the provider or the caller. */
  readonly answered?: (read: AnsweredRead) => void
  /** Set by main on a call of its own that signs, and on no call made inside it: told how the Crypto named the signature, before the call is answered. */
  readonly signed?: (as: SignedAs) => void
  /**
   * Set by main on the one call of a chain that asks an integration to `canonical` or `mount` an address for a "Load sites from" row, or to `read` a mount made for a row with a server, and on no call made inside it: the row the
   * call serves, as the integration is told it (`IntegrationCallContext.row`).
   */
  readonly row?: CallRow
  /**
   * Set by main on the one call of a chain that must know the host which answers it (a mount of an address scheme's row or of a source, and a read of such a mount), and on no call made inside it: a provider that answers in a host of its own says which
   * host it asked once that host is started and before the call is sent, as the tunnel of the instance or none for the integration's own host, and waits for the answer: a throw or a rejection means the call is not sent.
   * `host` stands for that host's one start: another object once it was started afresh.
   */
  readonly hostAsked?: (route: CallTunnel | undefined, host?: object) => void | Promise<void>
  /**
   * The names the chain's calls to an integration were made with (the `name` of a names function), lower case and at most `MAX_CHAIN_NAMES`, the latest last,
   * carried by each call made inside it. Only a hint of which name a transaction the chain asks to sign may be for: the wallet shows a name from it only when
   * the bytes it signs hash to that name, so a chain that names a name it does not change shows nothing.
   */
  readonly names?: readonly string[]
}

/** The most names a chain carries. */
export const MAX_CHAIN_NAMES = 4

export type NestedCall =
  | { readonly ok: true, readonly context: CallContext }
  | { readonly ok: false, readonly code: 'limit' | 'timeout' }

/** The context of a call a page made at `now`, with `deadlineMs` (never above `USE_LIMITS.maxCallMs`) to answer, or with no deadline when the function declares none. */
export function topLevel (caller: Principal, now: number, deadlineMs: number | undefined, onBehalfOf?: string, sender?: number, background?: true, lane?: CallLane, tunnel?: CallTunnel): CallContext {
  const deadlineAt = deadlineMs === undefined ? NO_DEADLINE : now + Math.min(deadlineMs, USE_LIMITS.maxCallMs)
  return { caller, ...(onBehalfOf === undefined ? {} : { onBehalfOf }), ...(sender === undefined ? {} : { sender }), ...(background === undefined ? {} : { background }), ...(lane === undefined ? {} : { lane }), ...(tunnel === undefined ? {} : { tunnel }), depth: 1, deadlineAt }
}

/**
 * `context` once the person let its call go on: the time the function declares starts at their yes, so the time they took is not the call's. A call made inside another keeps that call's time.
 */
export const oncePermitted = (context: CallContext, now: number, deadlineMs: number | undefined): CallContext =>
  context.depth > 1 || deadlineMs === undefined ? context : { ...context, deadlineAt: now + Math.min(deadlineMs, USE_LIMITS.maxCallMs) }

/**
 * The context of a call `caller` makes inside `parent`: one level deeper,
 * serving the same party, with the parent's deadline less `hopMarginMs`.
 * Refused as `'limit'` past `MAX_CALL_DEPTH` and as `'timeout'` when no time is left. A call with no deadline leaves its nested calls none to run
 * out of: they take their own function's deadline, when it has one (`deadlineAt` is the earlier of the two), or none.
 */
export function nested (parent: CallContext, caller: Principal, now: number, hopMarginMs: number = HOP_MARGIN_MS): NestedCall {
  if (parent.depth + 1 > MAX_CALL_DEPTH) return { ok: false, code: 'limit' }
  const deadlineAt = parent.deadlineAt - hopMarginMs
  if (deadlineAt <= now) return { ok: false, code: 'timeout' }
  return {
    ok: true,
    context: {
      caller,
      root: parent.root ?? parent.caller,
      ...(parent.onBehalfOf === undefined ? {} : { onBehalfOf: parent.onBehalfOf }),
      ...(parent.sender === undefined ? {} : { sender: parent.sender }),
      ...(parent.lane === undefined ? {} : { lane: parent.lane }),
      ...(parent.tunnel === undefined ? {} : { tunnel: parent.tunnel }),
      ...(parent.lines === undefined ? {} : { lines: parent.lines }),
      ...(parent.readThrough === undefined ? {} : { readThrough: parent.readThrough }),
      ...(parent.answered === undefined ? {} : { answered: parent.answered }),
      ...(parent.names === undefined ? {} : { names: parent.names }),
      depth: parent.depth + 1,
      deadlineAt
    }
  }
}

/** The reason a call's signal is aborted with by a caller that gave up on a silent provider before the call's own deadline: the router counts it as a missed deadline, not as a caller that left. */
export const OVERDUE: unique symbol = Symbol('call overdue')
