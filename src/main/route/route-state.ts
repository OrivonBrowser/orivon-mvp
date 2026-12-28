// The rule that says whether, and through which tunnel, an origin is sent. Pure.
//
// Every origin goes through one tunnel, named by its key (`tunnel-keys.ts`), or is `off`. The browser's default says which when the origin has
// no entry of its own: `off` while the whole browser is not on a tunnel, else the default tunnel. An entry overrides it.
// Where a website lives follows its entry alone (`site-partition.ts`'s `profileOf`), never the default, so that turning the
// default over moves no website's storage; a tunnel picked is always an entry, even when it is the default's.

/** A tunnel's key. A key no tunnel answers to is refused by the routes, never read as no tunnel. */
export type TunnelKind = string

/** Words that stand for something else where a key is stored, so no tunnel may have one. */
const TAKEN: ReadonlySet<string> = new Set(['off', 'direct', 'held', 'own', 'browser', 'unknown'])

/** What a person set for one origin: a tunnel, or `off` for none. */
export type TunnelEntry = TunnelKind | 'off'

/**
 * How what a page calls for leaves, read off the session the page runs in (`../sessions/page-way.ts`): the tunnel of the profile it
 * runs in; `own` for a page in any other session, whose origin's own route stands (an app's, the browser's, or none); `unknown` when it cannot be told, which is refused.
 */
export type PageWay = TunnelKind | 'own' | 'unknown'

/** Whether `value` can be a tunnel's key, known or not. */
export function isTunnelKind (value: unknown): value is TunnelKind {
  return typeof value === 'string' && /^[a-z0-9][a-z0-9-]{0,63}$/.test(value) && !TAKEN.has(value)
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
