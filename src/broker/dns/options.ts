// What `orivon.net.resolve` takes from outside the broker: where the person has names asked, how Orivon's own
// DNS-over-HTTPS request is sent, and which names Orivon answers itself.

/** Where one question goes: a DNS-over-HTTPS server, or the servers this computer is set to use. */
export type DnsWhere = { readonly kind: 'doh', readonly url: string } | { readonly kind: 'system' }

export interface DnsResolveOptions {
  /**
   * Read for every question. `routed` asks where an app with a route of its own asks: the setting's provider whatever
   * this computer's network can reach, and `system` where the setting names none (a route cannot reach those).
   */
  readonly where: (routed: boolean) => DnsWhere
  /** One DNS-over-HTTPS POST (RFC 8484) as Orivon's own requests are made; answers the response's bytes. */
  readonly post: (url: string, query: Uint8Array, signal: AbortSignal) => Promise<Uint8Array>
  /** The system's servers, as `dns.getServers()` writes them. */
  readonly systemServers: () => readonly string[]
  /** Whether this name is never put to DNS: one Orivon or an integration answers, or one under a top-level domain the internet's DNS does not hold. */
  readonly servesName: (hostname: string) => boolean
  /** Extra certificate authorities for DNS over HTTPS through a route; for tests. */
  readonly routedCa?: string
}
