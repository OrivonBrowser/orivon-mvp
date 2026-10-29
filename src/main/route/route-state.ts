// The rule that says whether, and through which tunnel, an origin is sent. Pure.
//
// Every origin is `nym`, `socks5` (the person's own proxy), `integration` (the tunnel integration the person made active) or `off`. The browser's default says which when the origin has
// no entry of its own: `off` while the whole browser is not on a tunnel, else the default tunnel. An entry overrides it.
// Where a website lives follows its entry alone (`site-partition.ts`'s `profileOf`), never the default, so that turning the
// default over moves no website's storage; a tunnel picked is always an entry, even when it is the default's.

/**
 * The tunnels an origin can be sent through. `integration` is whichever installed tunnel integration is active, not a particular
 * one: the registry says which, and while none is, an origin that picked it goes through the built-in tunnel (`route-hub.ts`).
 */
export type TunnelKind = 'nym' | 'socks5' | 'integration'

export const TUNNEL_KINDS: readonly TunnelKind[] = ['nym', 'socks5', 'integration']

/** A tunnel Orivon provides itself, as the tunnel pages list them. */
export type BuiltInTunnel = 'nym' | 'socks5'

/**
 * How a page that lists the two built-in tunnels shows `kind`: a route through an installed tunnel reads there as the built-in
 * tunnel `fallback`, which is the one it falls back to, so it is never shown as no tunnel at all.
 */
export function shownAsBuiltIn<K extends TunnelKind | 'direct' | undefined> (kind: K, fallback: BuiltInTunnel = 'nym'): Exclude<K, 'integration'> | (K extends 'integration' ? BuiltInTunnel : never) {
  return (kind === 'integration' ? fallback : kind) as Exclude<K, 'integration'> | (K extends 'integration' ? BuiltInTunnel : never)
}

/** What a person set for one origin: a tunnel, or `off` for none. */
export type TunnelEntry = TunnelKind | 'off'

/** Whether `value` is one of the tunnels. */
export function isTunnelKind (value: unknown): value is TunnelKind {
  return value === 'nym' || value === 'socks5' || value === 'integration'
}

/** The state an origin has: its entry, else the browser's default (`defaultKind` while the whole browser is on a tunnel, else off). */
export function tunnelStateOf (entry: TunnelEntry | undefined, everywhere: boolean, defaultKind: TunnelKind): TunnelEntry {
  return entry ?? (everywhere ? defaultKind : 'off')
}

/**
 * The entry that makes an origin `wanted`: the tunnel itself, whatever the default says, so that a pick lives in its tunnel's
 * profile and never follows a later change of the default. Going through no tunnel is none while the whole browser is not on one
 * (the origin goes back to the default session), and `off` while it is.
 */
export function entryFor (wanted: TunnelEntry, everywhere: boolean): TunnelEntry | undefined {
  if (wanted !== 'off') return wanted
  return everywhere ? 'off' : undefined
}
