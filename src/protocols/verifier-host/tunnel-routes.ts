// The tunnels a website can have, as one list: what a route is named by everywhere in the host's protocol, and what the lists derived from it (`tunnel-answered-protocol.ts`) are made of.
// A leaf with no imports, so that the protocol file and the files it re-exports read it without a cycle.

/** The tunnels a website can have: the built-in anonymity network, the person's own SOCKS5 proxy, or the active third-party tunnel integration. */
export const TUNNEL_ROUTES = ['nym', 'socks5', 'integration'] as const
export type TunnelRoute = (typeof TUNNEL_ROUTES)[number]
