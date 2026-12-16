// What the Settings section says of the addresses the shell itself reads from, in words: the DNS-over-HTTPS servers, and where each local node says it listens. Read-only: nothing here changes an endpoint.
// An integration's servers are on its own page, a node's own state is its card in Available networks and its package's page, and a light client's state is its package's page, not this view.

export interface LightClientView {
  readonly endpoints: ReadonlyArray<{ readonly label: string, readonly urls: readonly string[] }>
}

export interface VerifierFacts {
  readonly endpoints: {
    /** The rows the nodes that show their endpoint give (`local-nodes.ts`), each with where the node listens. */
    readonly lent: LightClientView['endpoints']
    readonly dnsOverHttps: readonly string[]
  }
}

export function ago (ms: number): string {
  const minutes = Math.round(ms / 60_000)
  if (minutes < 1) return 'just now'
  if (minutes < 90) return `${String(minutes)} minute${minutes === 1 ? '' : 's'} ago`
  const hours = Math.round(minutes / 60)
  return hours < 48 ? `${String(hours)} hours ago` : `${String(Math.round(hours / 24))} days ago`
}

export function lightClientView (facts: VerifierFacts): LightClientView {
  return {
    endpoints: [
      ...facts.endpoints.lent,
      { label: 'DNS-over-HTTPS, for DNSLink', urls: facts.endpoints.dnsOverHttps }
    ]
  }
}

export interface LightClientLogLine {
  readonly level: 'log' | 'error'
  readonly text: string
}
