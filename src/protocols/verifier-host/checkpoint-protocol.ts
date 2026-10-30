// What the verifier host and the shell say of a light client's checkpoint: the form a root must take and the messages that carry
// one. `protocol.ts` re-exports it, so the host's whole vocabulary stays one import.
import type { EthTestNetwork } from './protocol.js'

/** A beacon block root, as a checkpoint must be: Helios, handed anything else, silently uses one compiled into it, about a year old. */
export const BLOCK_ROOT_PATTERN = /^0x[0-9a-f]{64}$/

/** A newer finalized checkpoint the light client verified, for the shell to store. */
export interface CheckpointFound {
  readonly type: 'checkpoint'
  readonly root: string
  readonly timestamp: number
}

/** A test network's light client is starting, or starting again: main answers with `checkpoint-given` of the same `id`, and only while the person has test networks on. */
export interface CheckpointWanted {
  readonly type: 'checkpoint-wanted'
  readonly id: number
  readonly network: EthTestNetwork
}

/** The answer to `checkpoint-wanted` `id`: a finalized block root for that network's light client to start from, absent when the shell has none to give. */
export interface CheckpointGiven {
  readonly type: 'checkpoint-given'
  readonly id: number
  readonly root?: string
}
