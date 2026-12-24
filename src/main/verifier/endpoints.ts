// The servers the verifier asks by default. Each is trusted for
// availability only: the light client proves what the RPC and the beacon
// API say, and every block and record from the rest is checked. The RPCs and the
// beacon API are contacted only while the light client runs: it starts on demand,
// sleeps after 10 minutes idle, and starts at launch only when its checkpoint is over 7 days old.

export const DEFAULT_ENDPOINTS = {
  // Each answer is proven, so any of these may serve a request; while all are healthy the earlier is asked first. Each must
  // resolve on Quad9, the default secure DNS, and give an eth_getProof with no key (tests/live-default-servers.test.ts).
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
  checkpointRootApis: ['https://mainnet-checkpoint-sync.stakely.io'],
  // Asked in this order while all are healthy. trustless-gateway.link is last because it hangs rather than
  // answers (provisional: it moves back up once it answers again).
  gateways: ['https://ipfs.orbitor.dev', 'https://ipfs.filebase.io', 'https://trustless-gateway.link'],
  // Bee-API origins serving `/chunks`. Empty: Swarm loads only from a node on this machine, which this build does not configure yet.
  swarmEndpoints: [] as readonly string[],
  ipnsNameServices: ['https://name.web3.storage'],
  dnsOverHttps: ['https://cloudflare-dns.com/dns-query', 'https://dns.google/resolve']
} as const
