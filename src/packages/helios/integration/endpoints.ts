// The servers Ethereum's and Gnosis Chain's light clients ask by default. Each is trusted for
// availability only: the light client proves what the RPC and the beacon API say, and every block and record from the rest is checked. The RPCs and the beacon
// API are contacted only while a light client runs: the Helios package's page starts it on demand, and nothing starts at launch.

import { CHAIN_PARAMS } from './chain-params.js'

export const ETHEREUM_ENDPOINTS = {
  // Each answer is proven, so any of these may serve a request; while all are healthy the earlier is asked first. Each must
  // resolve on Quad9, the default secure DNS, and give an eth_getProof with no key.
  executionRpcs: ['https://eth.rpc.blxrbdn.com', 'https://ethereum-rpc.publicnode.com', 'https://api.zan.top/eth-mainnet', 'https://ethereum-json-rpc.stakely.io'],
  // Asked before the ones above for logs, and for a transaction by its hash: what a `.og` name's history is read from. The ones
  // above refuse logs older than a day or refuse them all. Each must answer 9,000 blocks of old logs with no key.
  logRpcs: ['https://public-eth.nownodes.io', 'https://eth.api.pocket.network'],
  consensusRpc: 'https://ethereum-beacon-api.publicnode.com',
  // Asked, in order, when the one above gives no usable answer (light-client/beacon-failover.ts).
  consensusFallbackRpcs: ['https://lodestar-mainnet.chainsafe.io'],
  // Asked together, and only when the release's and the stored checkpoint have both aged past the limit: the checkpoint is
  // used when two operators name it and none that answers says otherwise (checkpoint-fetch.ts). The last kind answers a
  // block root and nothing else. scripts/data/refresh-eth-checkpoint.mjs asks the same three.
  checkpointBeaconApis: ['https://ethereum-beacon-api.publicnode.com', 'https://lodestar-mainnet.chainsafe.io'],
  checkpointRootApis: ['https://mainnet-checkpoint-sync.stakely.io']
} as const

/**
 * The servers a test network's light client asks: the Ethereum package's page runs it, for the wallet's reads while the person has test networks on (Settings > Developer). The same
 * trust as ETHEREUM_ENDPOINTS: availability only, every answer proven. The person's own servers (Settings > Web3) are for mainnet and are
 * not used here. The checkpoint is the newest of the one the release ships (`sepolia-checkpoint.json`, `hoodi-checkpoint.json`) and one agreed by
 * `checkpointBeaconApis` when the client starts (the package's `integration/checkpoints.ts`), the shipped one standing when they cannot be asked: a test network's consensus
 * server bootstraps only a checkpoint finalized minutes ago, so the shipped one is the fallback and the age bound. Sepolia's beacon server is
 * Lodestar's because publicnode serves no light-client data for it. `checkpointBeaconApis` are the two that scripts/data/refresh-eth-checkpoint.mjs
 * asks for each, and `genesisSeconds` the time of the network's first slot (`chain-params.ts` holds it; a test keeps the script's values and these the same).
 */
export const TESTNET_ENDPOINTS = {
  sepolia: {
    executionRpcs: ['https://ethereum-sepolia-rpc.publicnode.com', 'https://rpc.sepolia.ethpandaops.io'],
    consensusRpc: 'https://lodestar-sepolia.chainsafe.io',
    checkpointBeaconApis: ['https://lodestar-sepolia.chainsafe.io', 'https://ethereum-sepolia-beacon-api.publicnode.com'],
    genesisSeconds: CHAIN_PARAMS.sepolia.genesisSeconds
  },
  hoodi: {
    executionRpcs: ['https://ethereum-hoodi-rpc.publicnode.com', 'https://rpc.hoodi.ethpandaops.io', 'https://hoodi.drpc.org'],
    consensusRpc: 'https://ethereum-hoodi-beacon-api.publicnode.com',
    checkpointBeaconApis: ['https://ethereum-hoodi-beacon-api.publicnode.com', 'https://lodestar-hoodi.chainsafe.io'],
    genesisSeconds: CHAIN_PARAMS.hoodi.genesisSeconds
  }
} as const

/**
 * The servers Gnosis Chain's light client asks, only while something needs Gnosis (the Swarm node reads its chain). The same trust as
 * ETHEREUM_ENDPOINTS: availability only, every answer proven. Both consensus servers serve every light-client route, so each also vouches
 * for the checkpoint; the execution servers are in the order of how far back their proofs reach, widest first, because a server refuses a
 * proof for a block older than its window (32 to 750 blocks of 5 s). The release ships no Gnosis checkpoint, since one would be past its age at
 * install (`chain-params.ts`): at each start, and whenever the one held has aged out, the root both `checkpointBeaconApis` give is fetched
 * (the Helios package's `gnosis-checkpoints.ts`). Where the person named a consensus server, `checkpointBeaconApis` is not asked at all: that server alone gives the root.
 */
export const GNOSIS_ENDPOINTS = {
  executionRpcs: ['https://gnosis-rpc.publicnode.com', 'https://rpc.gnosischain.com', 'https://rpc.gnosis.gateway.fm'],
  consensusRpc: 'https://rpc-gbc.gnosischain.com',
  checkpointBeaconApis: ['https://rpc-gbc.gnosischain.com', 'https://gnosis-beacon-api.publicnode.com']
} as const
