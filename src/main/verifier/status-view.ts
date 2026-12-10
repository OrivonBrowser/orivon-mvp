// What the Settings section says of the addresses Orivon reads from, in words. Read-only: nothing here changes an endpoint.
// A node's own state is its card in Available networks and its package's page; the light clients' state is the Helios package's page, not this view.

export interface LightClientView {
  readonly endpoints: ReadonlyArray<{ readonly label: string, readonly urls: readonly string[] }>
}

export interface VerifierFacts {
  readonly endpoints: {
    readonly gateways: readonly string[]
    /** The rows the nodes that show their endpoint give (`local-nodes.ts`), each with where the node listens. */
    readonly lent: LightClientView['endpoints']
    /** The IPFS node's endpoint, while the person reads IPFS from it. */
    readonly ipfsNodeEndpoints?: readonly string[]
    readonly ipnsNameServices: readonly string[]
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
      ...(facts.endpoints.ipfsNodeEndpoints === undefined
        ? [{ label: 'IPFS gateways', urls: facts.endpoints.gateways }]
        : [{ label: 'IPFS node, on this computer', urls: facts.endpoints.ipfsNodeEndpoints ?? [] }, { label: 'IPFS gateways, only for a site you load through them', urls: facts.endpoints.gateways }]),
      ...facts.endpoints.lent,
      { label: 'IPNS name services', urls: facts.endpoints.ipnsNameServices },
      { label: 'DNS-over-HTTPS, for DNSLink', urls: facts.endpoints.dnsOverHttps }
    ]
  }
}

export interface LightClientLogLine {
  readonly level: 'log' | 'error'
  readonly text: string
}
