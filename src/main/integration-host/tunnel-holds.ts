// The calls an integration's own host holds that it was handed for a tunnel. A host that answers one leaves by the route its site's entry or the nodes setting gave it, and a call that goes
// on reads the new route for its next connection when that moves, so a host that holds such a call is ended when its route moves (`host-moves.ts`) and the call ends `unavailable`. No Electron.

export interface TunnelHolds {
  /** The own host of `principal` begins to answer a call it was handed for a tunnel. The returned end is called when the call, or the stream it answers with, is over, and does nothing the second time. */
  readonly begin: (principal: string) => () => void
  /** Whether the own host of `principal` holds such a call now. */
  readonly holding: (principal: string) => boolean
  /** The host of `principal` is gone: the calls it held no longer count. */
  readonly clear: (principal: string) => void
}

export function createTunnelHolds (): TunnelHolds {
  const held = new Map<string, Set<symbol>>()
  return {
    begin: (principal) => {
      const call = Symbol('call')
      const calls = held.get(principal) ?? new Set<symbol>()
      calls.add(call)
      held.set(principal, calls)
      return () => {
        const open = held.get(principal)
        if (open === undefined || !open.delete(call)) return
        if (open.size === 0) held.delete(principal)
      }
    },
    holding: (principal) => held.has(principal),
    clear: (principal) => { held.delete(principal) }
  }
}

/** The holds of this process: the providers begin them, and the integration host ends the hosts that hold one when a route moves. */
export const TUNNEL_HOLDS: TunnelHolds = createTunnelHolds()
