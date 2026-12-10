// The servers the verifier asks by default for what it reads itself, chosen by the ENS and IPFS spike (docs/planning/spike-results/ens-ipfs.md). Each is trusted for
// availability only: every block and record from them is checked. The servers a light client asks are held by the light client's own package.

export const DEFAULT_ENDPOINTS = {
  // Asked in this order while all are healthy. trustless-gateway.link is last because it hangs rather than
  // answers (provisional: it moves back up once it answers again).
  gateways: ['https://ipfs.orbitor.dev', 'https://ipfs.filebase.io', 'https://trustless-gateway.link'],
  ipnsNameServices: ['https://name.web3.storage'],
  dnsOverHttps: ['https://cloudflare-dns.com/dns-query', 'https://dns.google/resolve']
} as const
