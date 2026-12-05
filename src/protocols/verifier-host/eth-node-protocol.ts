// What the verifier host and main say to each other about the Ethereum nodes a name is read through: the networks a read may name, the code
// their reads wait on, the bounds of the list and of a call, the shape of a node as the host is told of it, the messages that carry a call and
// its answer, and how an Ethereum read and a read for a principal's code are answered.
// The same messages carry a call to an installed name resolver (`name-resolver-protocol.ts`). `protocol.ts` re-exports it, so the host's
// whole vocabulary stays one import.

import type { NamesCode } from './name-resolver-protocol.js'
import type { TunnelRoute } from './protocol.js'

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
/** The handle no list main sent holds, which names the readers of a resolver past the most a reply may name: the evidence reads it as a node nobody rated. */
export const UNNAMED_READER = 'nunnamed'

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
  /**
   * `proven`, `block`: what the node that answered said of the answer (`StandardRouter` `proof: 'with'`): it checked this very answer, and at which block. Absent: it said nothing, or the call asked no proof.
   * `provedBy`, of a call to a name resolver: the handles main gives the providers whose answers the resolver's own reads were made through, at most `MAX_ETH_PROVIDERS` of them, one that no list main
   * sent holds among them (`UNNAMED_READER`) standing for each provider past that. Absent: no read of the resolver went through a provider.
   */
  | { readonly type: 'code-reply', readonly id: number, readonly ok: true, readonly value: unknown, readonly proven?: true, readonly block?: number, readonly provedBy?: readonly string[] }
  | { readonly type: 'code-reply', readonly id: number, readonly ok: false, readonly code: CodeCallFailure }

/** The lane of a `code-call` whose answer the person waits on: the load of a page they asked to open, never a frame's or a file's. Absent: any other call. */
export type CodeCallLane = 'page'

/**
 * The host asks the Ethereum node `provider` (a handle main gave it) to answer one function of the read-only code, or an installed name
 * resolver to answer `NAMES_0_1.resolve` for one name of its namespace, for the load `onBehalfOf` names, within `deadlineMs`. Main answers
 * with `code-reply` of the same `id`, and only for a handle it last sent for that code; it never walks on to another provider. `progress: true`: the host
 * shows the provider's lines of what it is doing for this call, so main sends them as `call-progress`. `lane: 'page'`: main keeps room for the call beside
 * the calls it counts apart; the provider is never told. `route`: the call is made for the load of a website in that tunnel's profile, so main serves it, and every
 * call made inside it, as it serves that website (`ServedParties.tunnel`); absent: the load is not in a tunnel's profile.
 */
export interface CodeCallMessage {
  readonly type: 'code-call'
  readonly id: number
  readonly code: typeof ETH_READONLY_CODE | NamesCode
  readonly fn: string
  readonly args: readonly unknown[]
  readonly deadlineMs: number
  readonly onBehalfOf: string
  readonly provider: string
  readonly progress?: true
  readonly lane?: CodeCallLane
  readonly route?: TunnelRoute
}

/** The host no longer waits for the answer to `code-call` `id`: main stops that call. */
export interface CodeCancelMessage { readonly type: 'code-cancel', readonly id: number }

/**
 * The Ethereum networks a page's read may name. Mainnet is the default; a test network answers only while the person has them on
 * (`HostConfig.ethTestnets`), and each has a light client of its own that starts at the first read of that network.
 */
export const ETH_NETWORKS = ['mainnet', 'sepolia', 'hoodi'] as const
export type EthNetwork = typeof ETH_NETWORKS[number]
export type EthTestNetwork = Exclude<EthNetwork, 'mainnet'>
export const ETH_TEST_NETWORKS: readonly EthTestNetwork[] = ['sepolia', 'hoodi']

/** What a read of a test network is answered while the person has them off. */
export const TESTNETS_OFF_REASON = 'test networks are off'

/**
 * Why an Ethereum request got no answer: `refused` for a method or parameters the host never serves, `unavailable` for a client that is off, unsynced or unreachable (a send has then reached no server),
 * `unverifiable` for an answer that failed its proof, `reverted` for a call the chain refused, `failed` for the rest. Of a send alone: `rejected` for a server that answered it will not take the transaction,
 * and `undetermined` for one that was sent and gave no usable answer, so the network may hold it.
 */
export type EthRpcFailure = 'refused' | 'unavailable' | 'unverifiable' | 'reverted' | 'failed' | 'rejected' | 'undetermined'

/** Who answered an Ethereum read. `proven`: the answer was checked against the consensus the light client follows, which not every method can be; `block` is the block it was read at, when that is known. */
export interface EthAnsweredBy {
  readonly provider: 'helios' | 'fixture'
  readonly proven: boolean
  readonly block?: number
  /** The network the answer is of (a test network, or Gnosis Chain); left out for mainnet. */
  readonly network?: EthTestNetwork | 'gnosis'
  /** How many pieces a log query was checked in, when it was more than one (`log-reads.ts`). */
  readonly pieces?: number
}

export type EthRpcReply =
  /** `offchainLookup`: the revert data of an EIP-3668 lookup that a call was told not to follow (`ccipRead` false); `result` is then null. */
  | { readonly ok: true, readonly result: unknown, readonly answeredBy: EthAnsweredBy, readonly offchainLookup?: string }
  /** `data`: the revert data of a `reverted` call. */
  | { readonly ok: false, readonly failure: EthRpcFailure, readonly reason: string, readonly data?: string }

/** Why a read or a keep for a principal's code got no answer: `refused` for what the host never does, `unavailable` for no source that could serve, `unverifiable` for a source that lied, `not-found` for a path or content that is not there, `limit` for past a size. */
export type CodeFailure = 'refused' | 'unavailable' | 'unverifiable' | 'not-found' | 'limit'

export type CodeReply<T extends object = Record<never, never>> = (T & { readonly ok: true }) | { readonly ok: false, readonly failure: CodeFailure, readonly reason: string }
