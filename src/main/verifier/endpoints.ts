// The servers the verifier asks by default, chosen by the ENS and IPFS spike
// (docs/planning/spike-results/ens-ipfs.md). Each is trusted for
// availability only: the light client proves what the RPC and the beacon
// API say, and every block and record from the rest is checked. The RPCs and the
// beacon API are contacted only while the light client runs: it starts on demand,
// sleeps after 10 minutes idle, and starts at launch only when its checkpoint is over 7 days old.

export const DEFAULT_ENDPOINTS = {
  // Each answer is proven, so any of these may serve a request; the first is the fastest measured.
  executionRpcs: ['https://eth.drpc.org', 'https://rpc.mevblocker.io', 'https://ethereum-rpc.publicnode.com'],
  consensusRpc: 'https://ethereum-beacon-api.publicnode.com',
  // Asked together, and only when the release's and the stored checkpoint have both aged past the limit: the checkpoint is used
  // only if every one answers and they agree (checkpoint-fetch.ts). scripts/refresh-eth-checkpoint.mjs asks the same two.
  checkpointBeaconApis: ['https://ethereum-beacon-api.publicnode.com', 'https://lodestar-mainnet.chainsafe.io'],
  // Asked in this order while all are healthy. trustless-gateway.link is last because it hangs rather than
  // answers (provisional: it moves back up once it answers again).
  gateways: ['https://ipfs.orbitor.dev', 'https://ipfs.filebase.io', 'https://trustless-gateway.link'],
  // Bee-API origins serving `/chunks`. Empty: Swarm loads only from a node on this machine, which this build does not configure yet.
  swarmEndpoints: [] as readonly string[],
  ipnsNameServices: ['https://name.web3.storage'],
  dnsOverHttps: ['https://cloudflare-dns.com/dns-query', 'https://dns.google/resolve']
} as const

/**
 * The servers a test network's light client asks, used only while the person has test networks on (Settings > Developer). The same
 * trust as DEFAULT_ENDPOINTS: availability only, every answer proven. The person's own servers (Settings > Web3) are for mainnet and are
 * not used here. The checkpoint is the newest of the one the release ships (`sepolia-checkpoint.json`, `hoodi-checkpoint.json`) and one agreed by
 * `checkpointBeaconApis` when the host starts (testnet-config.ts), the shipped one standing when they cannot be asked: a test network's consensus
 * server bootstraps only a checkpoint finalized minutes ago, so the shipped one is the fallback and the age bound. Sepolia's beacon server is
 * Lodestar's because publicnode serves no light-client data for it. `checkpointBeaconApis` are the two that scripts/refresh-eth-checkpoint.mjs
 * asks for each, and `genesisSeconds` the time of the network's first slot; a test keeps the script's values and these the same.
 */
export const TESTNET_ENDPOINTS = {
  sepolia: {
    executionRpcs: ['https://ethereum-sepolia-rpc.publicnode.com', 'https://rpc.sepolia.ethpandaops.io'],
    consensusRpc: 'https://lodestar-sepolia.chainsafe.io',
    checkpointBeaconApis: ['https://lodestar-sepolia.chainsafe.io', 'https://ethereum-sepolia-beacon-api.publicnode.com'],
    genesisSeconds: 1_655_733_600
  },
  hoodi: {
    executionRpcs: ['https://ethereum-hoodi-rpc.publicnode.com', 'https://rpc.hoodi.ethpandaops.io', 'https://hoodi.drpc.org'],
    consensusRpc: 'https://ethereum-hoodi-beacon-api.publicnode.com',
    checkpointBeaconApis: ['https://ethereum-hoodi-beacon-api.publicnode.com', 'https://lodestar-hoodi.chainsafe.io'],
    genesisSeconds: 1_742_213_400
  }
} as const
