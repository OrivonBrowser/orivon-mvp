// What the verifier host and main say to each other about the active row of an address scheme an integration serves: the code the calls are made
// under, the shape of a call and of its answer. `protocol.ts` re-exports it, so the host's whole vocabulary stays one import.

import type { GatherFailure } from './gather-protocol.js'
import type { TunnelRoute } from './protocol.js'

/** The code the host's calls to the active row of a scheme are made under. */
export const PROTOCOL_CODE = 'PROTOCOL_0_1'

/** A name as it is written after `scheme://`, with the qualifier of digits a claimed scheme may end it in: all that is asked of a row as `canonical`. */
export const PROTOCOL_WRITTEN_NAME = /^[A-Za-z0-9._~:-]{1,253}$/
/** A canonical name, which has to fit a host label once the dots are made hyphens, and is all that is asked of a row as `mount`. */
export const PROTOCOL_CANONICAL_NAME = /^[a-z0-9.-]{1,253}$/

/** The path of a read, percent-encoded as the page asked for it, and its query without the question mark: all a row is asked to read. */
export const PROTOCOL_PATH = /^\/[\x21-\x7e]{0,1023}$/
export const PROTOCOL_QUERY = /^[\x20-\x7e]*$/

/** The longest query, in the form it is read from an address (without its question mark). */
export const MAX_PROTOCOL_QUERY = 2048
/** The farthest offset a read may name, and the most a read may ask for: the bounds of `PROTOCOL_0_1`'s read. */
export const MAX_PROTOCOL_OFFSET = 512 * 1024 * 1024

/** What a read may ask of a mount in place of bytes: the entries of the folder at the path (`list`), or what the path is and its size (`stat`). */
export const PROTOCOL_FORMS = ['list', 'stat'] as const
export type ProtocolForm = typeof PROTOCOL_FORMS[number]

/** One call to a row, in the shapes of `PROTOCOL_0_1`: the scheme is the message's, and a read names the mount it reads and the address it was made for, and the form it asks for when it asks for no bytes. */
export type ProtocolCall =
  | { readonly fn: 'canonical', readonly name: string }
  | { readonly fn: 'mount', readonly name: string, readonly partition: string }
  | { readonly fn: 'read', readonly name: string, readonly mountId: string, readonly path: string, readonly query: string, readonly offset: number, readonly length: number, readonly form?: ProtocolForm }

/**
 * The host asks the active row of `scheme`, which `row` stands for (the handle `protocol-schemes` gave), for one step of a load `onBehalfOf` names
 * ("load of fixproto://hello"), in the profile space whose opaque key is `partition`, within `deadlineMs`. Main answers with `protocol-reply` of the
 * same `id`, and only while that row is the active, unrevoked row of the scheme. `progress: true`: the host shows the row's lines of what it is doing
 * for this call, so main sends them as `call-progress` of kind `protocol`. `route` is the tunnel the load is made in (absent: directly), on every call of the
 * load: main asks the row's instance on that tunnel, as it does for a name walked in a tunnel's profile, and a row that reads through a node reaches no node but the one on it.
 */
export interface ProtocolCallMessage {
  readonly type: 'protocol-call'
  readonly id: number
  readonly row: string
  readonly scheme: string
  readonly onBehalfOf: string
  readonly partition: string
  readonly deadlineMs: number
  readonly call: ProtocolCall
  /**
   * The tunnel the load is made in, which the connection it arrived on decided, or the tunnel the website of the load has on by itself: main asks the integration's instance on that
   * tunnel's route, whose own requests leave by it, and no other. Left out for a load on the direct route. Every call of one load carries the same, `read` included, since the mount a
   * `mount` made lives in that instance.
   */
  readonly route?: TunnelRoute
  /** The scope the load was stamped with, when it was: a call to a row a site serves for its own pages is answered only with the live token of that site's scope. */
  readonly scope?: string
  /**
   * The partition the call's key was made from, when it is a website's own origin: main makes the stamp the row is handed from it and the generation a Delete of the website raised, so the next
   * load of the website is handed another space than the one retired. Left out for a partition that names its own generation (a code read's) and for a call that serves no space.
   */
  readonly origin?: string
  /** Set on a `mount` of a load that has no profile space: its `partition` is a key made for that load alone and no website's, so main makes no stamp and hands no sender a space for it. Never with `origin`. */
  readonly unspaced?: true
  readonly progress?: true
}

/** The host no longer waits for the answer to `protocol-call` `id`: main stops that call. */
export interface ProtocolCancelMessage { readonly type: 'protocol-cancel', readonly id: number }

/** The answer to `protocol-call` `id`, or why there is none. */
export type ProtocolReplyMessage =
  | { readonly type: 'protocol-reply', readonly id: number, readonly ok: true, readonly value: unknown }
  | { readonly type: 'protocol-reply', readonly id: number, readonly ok: false, readonly code: GatherFailure }
