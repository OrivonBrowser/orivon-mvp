// What a host's channel allows an integration to ask: of the chain's `call`, and on its own behalf while it answers a call in a tunnel. No Electron.
/**
 * What an integration may ask of `ETH_NET_0_1.call`: never to follow an off-chain lookup. Reading the chain is free for any
 * consumer only while the node reaches nothing but the chain, and a lookup is an address the contract chose.
 */
export function withoutCcipRead (module: string | undefined, fn: string, args: readonly unknown[]): readonly unknown[] {
  if (module !== 'ETH_NET_0_1' || fn !== 'call' || args.length === 0 || args.length > 3) return args
  const options = args[2]
  if (options !== undefined && (typeof options !== 'object' || options === null || Array.isArray(options))) return args
  return [args[0], args[1] ?? 'latest', { ...(options as object | undefined), ccipRead: false }]
}

/**
 * The tunnel of a call a name resolver's host is answering that the host is not an instance on (`leaves`: its `route`, none for the own host), or undefined: a request on the integration's own behalf
 * made meanwhile would leave from this computer, carrying the name the website asked.
 */
export function tunnelNotLeftBy (served: readonly { readonly tunnel?: string }[], leaves: string | undefined): string | undefined {
  return served.find((context) => context.tunnel !== undefined && context.tunnel !== leaves)?.tunnel
}
