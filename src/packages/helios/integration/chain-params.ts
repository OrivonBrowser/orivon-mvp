// What differs between the chains a light client follows, and nothing else: the time of a chain's first slot, how long a slot and an epoch
// are, the chain id an execution server must answer, and how old a checkpoint may be before it is no longer safe to start from. Main reads it
// for the checkpoint (a slot's time, an epoch's first slot, an age bound) and the host for the chain check and the names of a client's lanes, so
// both apply one set of numbers. Pure data: no I/O, and nothing here decides anything.

import type { EthNetwork } from '../../../protocols/verifier-host/protocol.js'

/** The chains a light client follows: the Ethereum networks, and Gnosis Chain, whose consensus layer has other slot and epoch lengths. */
export type LightClientNetwork = EthNetwork | 'gnosis'

export interface ChainParams {
  /** How the chain is named in a sentence for the person. */
  readonly name: string
  /** The chain id an execution server of this chain answers to `eth_chainId`. */
  readonly chainId: number
  /** Unix seconds of the chain's first slot, which a slot's time is counted from. */
  readonly genesisSeconds: number
  readonly secondsPerSlot: number
  readonly slotsPerEpoch: number
  /** The longest a checkpoint may be and still be started from: past the weak-subjectivity period, validators who have since withdrawn could sign a fork that looks final. */
  readonly maxCheckpointAgeSeconds: number
  /** Whether a release ships a checkpoint for the chain to start from when none is fetched. A chain that ships none cannot start from the one a host was configured with once it has aged. */
  readonly checkpointShipped: boolean
}

const DAY = 24 * 60 * 60

/** Helios's own limit for the Ethereum networks, which its JavaScript build does not enforce. */
const ETHEREUM_MAX_AGE = 14 * DAY

export const CHAIN_PARAMS: Readonly<Record<LightClientNetwork, ChainParams>> = {
  mainnet: { name: 'Ethereum mainnet', chainId: 1, genesisSeconds: 1_606_824_023, secondsPerSlot: 12, slotsPerEpoch: 32, maxCheckpointAgeSeconds: ETHEREUM_MAX_AGE, checkpointShipped: true },
  sepolia: { name: 'Sepolia', chainId: 11_155_111, genesisSeconds: 1_655_733_600, secondsPerSlot: 12, slotsPerEpoch: 32, maxCheckpointAgeSeconds: ETHEREUM_MAX_AGE, checkpointShipped: true },
  hoodi: { name: 'Hoodi', chainId: 560_048, genesisSeconds: 1_742_213_400, secondsPerSlot: 12, slotsPerEpoch: 32, maxCheckpointAgeSeconds: ETHEREUM_MAX_AGE, checkpointShipped: true },
  // Provisional: 10 hours is the weak-subjectivity period the consensus specification's formula gives for Gnosis's validator set and churn
  // (about 460 epochs of 16 slots of 5 s), not a figure a client publishes. A release cannot ship a checkpoint that outlives it, so Gnosis has none.
  gnosis: { name: 'Gnosis Chain', chainId: 100, genesisSeconds: 1_638_993_340, secondsPerSlot: 5, slotsPerEpoch: 16, maxCheckpointAgeSeconds: 10 * 60 * 60, checkpointShipped: false }
}
