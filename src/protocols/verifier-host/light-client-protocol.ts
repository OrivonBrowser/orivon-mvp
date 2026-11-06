// What the shell and the verifier host say of a light client: the config one is started with, the state it reports, and the words and
// bounds that belong to Gnosis Chain's, which runs only while something reads the chain. `protocol.ts` re-exports it, so the host's whole
// vocabulary stays one import.
import type { PinnedFile } from '../local-node/protocol.js'
import type { LightClientNetwork } from './chain-params.js'

/** How long Gnosis Chain's light client keeps running after the last read of the chain (`gnosis-source.ts`), which the shell's words for it repeat. */
export const GNOSIS_IDLE_MS = 5 * 60_000

/** What a read of Gnosis Chain is answered while its light client is off and no reason is at hand. */
export const GNOSIS_OFF_REASON = 'the Gnosis Chain light client is off'

/**
 * The files of a light client's package: the directory they are in and the size and SHA-256 each must have. The host reads each file
 * once, hashes it and runs those bytes (`light-client/gnosis-build.ts`); a file that differs is refused, whatever is in the directory.
 */
export interface ClientBuild {
  readonly directory: string
  readonly files: readonly PinnedFile[]
}

export interface LightClientConfig {
  /** Asked in order: a request that fails or errors goes to the next. */
  readonly executionRpcs: readonly string[]
  readonly consensusRpc: string
  /** A finalized beacon block root, chosen by the shell. */
  readonly checkpoint: string
  /** The chain the servers and the checkpoint are of (`chain-params.ts`: an Ethereum network, or `gnosis`). Absent: mainnet. */
  readonly network?: LightClientNetwork
  /** Where the files of the client's package are, for a chain whose client is not the npm package (Gnosis Chain's). */
  readonly build?: ClientBuild
  /**
   * Of the addresses above, those the person named that are on this computer or their home network (`localhost`, or a loopback or
   * private address literal). They are reached by `local-rpc-fetch.ts` and by nothing else, never through a proxy or a tunnel; the host
   * checks each is such a literal and refuses to start the client if one is not, or if a local address above is missing from here.
   */
  readonly localEndpoints?: readonly string[]
  /** Whether the execution servers, and the consensus server, are the person's own and not Orivon's (the person's replace Orivon's, they are never added to them). Absent: Orivon's. */
  readonly ownServers?: { readonly execution: boolean, readonly consensus: boolean }
}

/**
 * Gnosis Chain's light client, which a read that names `gnosis` starts and the host stops again after a while with none. `client`: the servers, the files
 * of its build and the network; its checkpoint is `NO_CHECKPOINT`, because the client asks main for a fresh one each time it starts (`checkpoint-wanted`) and starts from no other.
 * `off`: why it cannot run, in words for the page.
 */
export interface GnosisHostConfig {
  readonly client?: LightClientConfig
  readonly off?: string
}

export type LightClientState =
  | { readonly state: 'off' }
  | { readonly state: 'starting' }
  | { readonly state: 'syncing', readonly since: number }
  /** `at`: when the newest verified block was produced, in ms, so a head that stopped advancing shows its age. `clockLeadMs`: how far this computer's clock is behind the chain's, negative when it is ahead, when the light client allows for it. */
  | { readonly state: 'synced', readonly block: number, readonly at: number, readonly clockLeadMs?: number }
  /**
   * `bootstrapMissing`: Helios could not start because the consensus server answered 404 to the bootstrap of the checkpoint it was given.
   * `ownServersFailed`: a server the person named is why: every execution server they named is in trouble or none is mainnet, or their
   * beacon server did not give the bootstrap, or, for a chain that ships no checkpoint, a checkpoint. Absent when the clock, or one of Orivon's servers, may be the cause.
   */
  | { readonly state: 'failed', readonly reason: string, readonly retryAt: number | undefined, readonly bootstrapMissing?: true, readonly ownServersFailed?: true }
