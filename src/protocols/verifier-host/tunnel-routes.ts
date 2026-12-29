// What a tunnel's key can be, and nothing of which tunnels there are: main names them in the host's config. A leaf with no imports, so that the protocol file and the files it
// re-exports read it without a cycle.

/** The key of a tunnel: what a route is named by everywhere in the host's protocol. */
export type TunnelRoute = string

/** Words that stand for something else where a route is written, so no tunnel has one. */
const TAKEN: ReadonlySet<string> = new Set(['off', 'direct', 'held', 'own', 'browser'])

/** Whether `value` has the form of a tunnel's key, the form main keeps (`route-state.ts`). Whether a tunnel answers to it is main's to say. */
export function isTunnelRoute (value: unknown): value is TunnelRoute {
  return typeof value === 'string' && /^[a-z0-9][a-z0-9-]{0,63}$/.test(value) && !TAKEN.has(value)
}
