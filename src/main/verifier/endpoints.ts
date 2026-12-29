// The servers the shell asks itself, for what it reads by name: DNS-over-HTTPS, for the records a DNS name publishes and for the lookups a routed node makes. Each is trusted for
// availability only: every answer is checked by the reader that asked. What an integration asks is its own, declared in its package.

export const DEFAULT_ENDPOINTS = {
  dnsOverHttps: ['https://cloudflare-dns.com/dns-query', 'https://dns.google/resolve']
} as const
