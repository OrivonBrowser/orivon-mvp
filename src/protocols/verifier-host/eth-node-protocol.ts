// What the verifier host and main say to each other about the Ethereum nodes a name is read through: the code their reads wait on, the
// bounds of the list and of a call, the shape of a node as the host is told of it, and the messages that carry a call and its answer.
// The same messages carry a call to an installed name resolver (`name-resolver-protocol.ts`). `protocol.ts` re-exports it, so the host's
// whole vocabulary stays one import.

import type { NAMES_CODE } from './name-resolver-protocol.js'

/** The code a name's Ethereum reads wait on, and the longest `onBehalfOf` a code wait may carry. */
export const ETH_READONLY_CODE = 'ETH_NET_0_1_READONLY'
export const MAX_ON_BEHALF_OF = 300

/** The longest method name and the most parameters an Ethereum read may carry. */
export const MAX_ETH_METHOD = 64
export const MAX_ETH_PARAMS = 8
/** The most JSON nodes an Ethereum read's answer may hold, and its deepest nesting: main refuses the whole reply beyond either. */
export const MAX_ETH_RESULT_NODES = 100_000
export const MAX_ETH_RESULT_DEPTH = 16
/** The most Ethereum nodes the host is told of, the longest handle that names one, and the most arguments and the longest time one call to a node may carry. */
export const MAX_ETH_PROVIDERS = 16
export const MAX_ETH_HANDLE = 32
export const MAX_CODE_CALL_ARGS = 8
export const MAX_CODE_CALL_MS = 60_000
/** A handle as main makes it: lower case letters and digits, so it names a node and nothing else. */
export const ETH_HANDLE_PATTERN = /^[a-z0-9]{1,32}$/

/**
 * One Ethereum node of the person's order, as the host is told of it. `helios` is the light client the host runs itself, wherever it
 * sits in the order. A `node` is any other provider, which only main can reach: `handle` is the short name main gave it (the host
 * hands it back to say which node to ask; main refuses one it did not give), `name` what the person sees, `state` why it cannot answer yet.
 */
export type EthProviderEntry =
  | { readonly kind: 'helios' }
  | { readonly kind: 'node', readonly handle: string, readonly name: string, readonly state?: EthNodeState }

/** What main knows of a node that cannot answer yet, for the words of a failure: it is still catching up with the chain, or still starting. */
export type EthNodeState = 'syncing' | 'starting'
export const ETH_NODE_STATES: readonly EthNodeState[] = ['syncing', 'starting']

/** Why a call to a node or a resolver got no answer: the codes a call through the standards ends in. */
export type CodeCallFailure = 'unavailable' | 'timeout' | 'denied' | 'limit' | 'invalid' | 'closed'
export const CODE_CALL_FAILURES: readonly CodeCallFailure[] = ['unavailable', 'timeout', 'denied', 'limit', 'invalid', 'closed']

/** The person's Ethereum nodes changed: no mount made under the old order is served again, and the next name is read through this one. */
export interface EthProvidersMessage { readonly type: 'eth-providers', readonly providers: readonly EthProviderEntry[] }

/** The answer to `code-call` `id`, or why there is none. */
export type CodeReplyMessage =
  | { readonly type: 'code-reply', readonly id: number, readonly ok: true, readonly value: unknown }
  | { readonly type: 'code-reply', readonly id: number, readonly ok: false, readonly code: CodeCallFailure }

/**
 * The host asks the Ethereum node `provider` (a handle main gave it) to answer one function of the read-only code, or an installed name
 * resolver to answer `NAMES_0_1.resolve` for one name of its namespace, for the load `onBehalfOf` names, within `deadlineMs`. Main answers
 * with `code-reply` of the same `id`, and only for a handle it last sent for that code; it never walks on to another provider. `progress: true`: the host
 * shows the provider's lines of what it is doing for this call, so main sends them as `call-progress`.
 */
export interface CodeCallMessage {
  readonly type: 'code-call'
  readonly id: number
  readonly code: typeof ETH_READONLY_CODE | typeof NAMES_CODE
  readonly fn: string
  readonly args: readonly unknown[]
  readonly deadlineMs: number
  readonly onBehalfOf: string
  readonly provider: string
  readonly progress?: true
}

/** The host no longer waits for the answer to `code-call` `id`: main stops that call. */
export interface CodeCancelMessage { readonly type: 'code-cancel', readonly id: number }
