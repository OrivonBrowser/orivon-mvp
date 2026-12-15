// What the verifier host and main say to each other about a call to an installed name resolver: the bounds of a call, the messages that carry it and
// its answer, the handles a reply names the providers its reads went through by, and how a read for a principal's code is answered.
// `protocol.ts` re-exports it, so the host's whole vocabulary stays one import.

import type { NamesCode } from './name-resolver-protocol.js'
import type { TunnelRoute } from './protocol.js'

/** The longest `onBehalfOf` a call may carry. */
export const MAX_ON_BEHALF_OF = 300

/** The most arguments one call to a name resolver may carry. */
export const MAX_CODE_CALL_ARGS = 8
/** The most provider handles one reply names, and the longest handle. A handle is made by main: lower case letters and digits, so it names a provider and nothing else. */
export const MAX_PROVIDER_HANDLES = 16
export const PROVIDER_HANDLE_PATTERN = /^[a-z0-9]{1,32}$/
/** The handle no provider main handed out holds, which names the readers of a resolver past the most a reply may name: the evidence reads it as a provider nobody rated. */
export const UNNAMED_READER = 'nunnamed'

/** Why a call to a name resolver got no answer: the codes a call through the standards ends in. */
export type CodeCallFailure = 'unavailable' | 'timeout' | 'denied' | 'limit' | 'invalid' | 'closed'
export const CODE_CALL_FAILURES: readonly CodeCallFailure[] = ['unavailable', 'timeout', 'denied', 'limit', 'invalid', 'closed']

/** The answer to `code-call` `id`, or why there is none. */
export type CodeReplyMessage =
  /**
   * `provedBy`: the handles main gives the providers whose answers the resolver's own reads were made through, at most `MAX_PROVIDER_HANDLES` of them, one that no provider main handed out holds among them
   * (`UNNAMED_READER`) standing for each provider past that. Absent: no read of the resolver went through a provider.
   */
  | { readonly type: 'code-reply', readonly id: number, readonly ok: true, readonly value: unknown, readonly provedBy?: readonly string[] }
  | { readonly type: 'code-reply', readonly id: number, readonly ok: false, readonly code: CodeCallFailure }

/** The lane of a `code-call` whose answer the person waits on: the load of a page they asked to open, never a frame's or a file's. Absent: any other call. */
export type CodeCallLane = 'page'

/**
 * The host asks the installed name resolver `provider` (a handle main gave it) to answer `NAMES_0_1.resolve` for one name of its namespace, for the load `onBehalfOf` names, within `deadlineMs`.
 * Main answers with `code-reply` of the same `id`, and only for a handle it last sent for that code; it never walks on to another provider. `progress: true`: the host shows the provider's lines of
 * what it is doing for this call, so main sends them as `call-progress`. `lane: 'page'`: main keeps room for the call beside the calls it counts apart; the provider is never told. `route`: the call
 * is made for the load of a website in that tunnel's profile, so main serves it, and every call made inside it, as it serves that website (`ServedParties.tunnel`); absent: the load is not in a tunnel's profile.
 * `background: true`: the load is a read main made for no tab (a score provider's file read for an install) that the host mounts itself, so main makes the call as work no tab caused, which the report's lookup counts leave out;
 * absent or `false`: it is not. A walk the name's front asked for, shared with pages, says nothing and is counted. Only a read that carries the run's own-read secret makes the host say it, and never together with `lane: 'page'`.
 */
export interface CodeCallMessage {
  readonly type: 'code-call'
  readonly id: number
  readonly code: NamesCode
  readonly fn: string
  readonly args: readonly unknown[]
  readonly deadlineMs: number
  readonly onBehalfOf: string
  readonly provider: string
  readonly progress?: true
  readonly lane?: CodeCallLane
  readonly route?: TunnelRoute
  readonly background?: boolean
}

/** The host no longer waits for the answer to `code-call` `id`: main stops that call. */
export interface CodeCancelMessage { readonly type: 'code-cancel', readonly id: number }

/** Why a read or a keep for a principal's code got no answer: `refused` for what the host never does, `unavailable` for no source that could serve, `unverifiable` for a source that lied, `not-found` for a path or content that is not there, `limit` for past a size. */
export type CodeFailure = 'refused' | 'unavailable' | 'unverifiable' | 'not-found' | 'limit'

export type CodeReply<T extends object = Record<never, never>> = (T & { readonly ok: true }) | { readonly ok: false, readonly failure: CodeFailure, readonly reason: string }
