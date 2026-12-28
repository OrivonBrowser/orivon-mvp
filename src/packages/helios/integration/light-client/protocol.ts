// What a light client is started with, what it reports, and the bounds that belong to it: the config, the state, the form a checkpoint root must take, and the report that
// carries a newer checkpoint. Core's verifier host knows none of it: the client runs in the package's page.
import type { Eip1193Provider } from '../../../../protocols/resolution/eth-net-selection.js'
import type { LightClientNetwork } from '../chain-params.js'
import type { LightClientFailure } from './helios-errors.js'
import type { ServerCounts } from './server-tally.js'

/** A beacon block root, as a checkpoint must be: Helios, handed anything else, silently uses one compiled into it, about a year old. */
export const BLOCK_ROOT_PATTERN = /^0x[0-9a-f]{64}$/

/**
 * What the config holds for a chain that ships no checkpoint (Gnosis Chain's): a root that passes the form and names no block. The client never starts from
 * it (`light-client.ts` fails the attempt when the renewal gives nothing); it starts from the root its runner fetches each time it starts.
 */
export const NO_CHECKPOINT = `0x${'00'.repeat(32)}`

/** How long Gnosis Chain's light client keeps running after the last read of the chain: the Helios package's page stops it then. */
export const GNOSIS_IDLE_MS = 5 * 60_000

export interface LightClientConfig {
  /** Asked in order: a request that fails or errors goes to the next. */
  readonly executionRpcs: readonly string[]
  /** Asked before those for logs and for a transaction by its hash, and for nothing else. Absent: none, as when the person named their own. */
  readonly logRpcs?: readonly string[]
  readonly consensusRpc: string
  /** Beacon servers asked, in order, when `consensusRpc` gives no usable answer. Absent: none, as when the person named their own. */
  readonly consensusFallbackRpcs?: readonly string[]
  /** `consensusRpc` was found unreachable lately: it is asked after the others until it answers the request that tries it again. */
  readonly consensusSilent?: true
  /** `consensusRpc` was found lately to stop part way through a long answer: only what is short is asked of it. */
  readonly consensusCut?: true
  /** A finalized beacon block root, chosen by the shell. */
  readonly checkpoint: string
  /** The chain the servers and the checkpoint are of (`chain-params.ts`: an Ethereum network, or `gnosis`). Absent: mainnet. */
  readonly network?: LightClientNetwork
  /**
   * Of the addresses above, those the person named that are on this computer or their home network (`localhost`, or a loopback or
   * private address literal). They are reached by `local-rpc-fetch.ts` and by nothing else, never through a proxy or a tunnel; the host
   * checks each is such a literal and refuses to start the client if one is not, or if a local address above is missing from here.
   */
  readonly localEndpoints?: readonly string[]
  /** Whether the execution servers, and the consensus server, are the person's own and not Orivon's (the person's replace Orivon's, they are never added to them). Absent: Orivon's. */
  readonly ownServers?: { readonly execution: boolean, readonly consensus: boolean }
  /** How far this computer's clock is behind the servers', negative when ahead, as the package measured it for the checkpoint; the client's own measurements replace it. Absent: nothing was measured, or the clock is right. */
  readonly clockLeadMs?: number
}

/** Every server a client started on `config` may ask, and so every origin its fetch reaches. */
export const serversNamedBy = (config: LightClientConfig): string[] => [...config.executionRpcs, ...(config.logRpcs ?? []), config.consensusRpc, ...(config.consensusFallbackRpcs ?? [])]

export type LightClientState =
  | { readonly state: 'off' }
  | { readonly state: 'starting' }
  | { readonly state: 'syncing', readonly since: number }
  /** `at`: when the newest verified block was produced, in ms, so a head that stopped advancing shows its age. `clockLeadMs`: how far this computer's clock is behind the chain's, negative when it is ahead, when the light client allows for it. `olderHeadMinutes`: present while only a fallback beacon server answers and its older block is what is read, that many minutes old. */
  | { readonly state: 'synced', readonly block: number, readonly at: number, readonly olderHeadMinutes?: number, readonly clockLeadMs?: number, readonly clockLeadBroad?: true }
  /**
   * `bootstrapMissing`: Helios could not start because the consensus server answered 404 to the bootstrap of the checkpoint it was given.
   * `ownServersFailed`: a server the person named is why: every execution server they named is in trouble or none is mainnet, or their
   * beacon server did not give the bootstrap, or, for a chain that ships no checkpoint, a checkpoint. Absent when the clock, or one of Orivon's servers, may be the cause.
   * `code`: the same reason as one fixed word, for a bug report. `clockLeadMs`: what the servers said this computer's clock is behind theirs by, when this attempt asked them.
   */
  | { readonly state: 'failed', readonly reason: string, readonly retryAt: number | undefined, readonly bootstrapMissing?: true, readonly ownServersFailed?: true, readonly code?: LightClientFailure, readonly clockLeadMs?: number }

/** What a light client says of itself to whoever runs it: its state, a newer finalized checkpoint it verified, for the runner to store, and how each attempt at an execution server ended (`problem` is the status or code in words, never an address; none when the server answered). */
export type LightClientReport =
  | { readonly type: 'status', readonly status: LightClientState }
  | { readonly type: 'checkpoint', readonly root: string, readonly timestamp: number }
  | { readonly type: 'server', readonly problem: string | undefined }
  /** How each server this client asks has answered since it started: counts by place in the list, for a bug report. */
  | { readonly type: 'eth-servers', readonly servers: readonly ServerCounts[] }
  /** The first beacon server gave nothing while another answered (`silent`), or has answered again; `cut`: it stopped part way through a long answer that another gave whole. */
  | { readonly type: 'beacon-reach', readonly silent: boolean, readonly cut?: true }

export interface LightClient {
  /** Throws a ResolutionError `not-synced` while the client cannot yet prove anything. */
  readonly provider: Eip1193Provider
  /** Logs and transactions of history older than `provider` proves, asked of the same servers through the same route and failover, unproven. */
  readonly serverReads: Eip1193Provider
  status: () => LightClientState
  /** Gives the client back: its timers, its WebAssembly and its place among the process's clients. Absent for a client that lives as long as the host. */
  readonly stop?: () => Promise<void>
  /** Makes the next attempt to start now, if one is waiting; `atOnce` when the computer has come back online. */
  readonly retryNow?: (atOnce?: boolean) => void
}
