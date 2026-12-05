// The calls an integration's own host holds that it was handed for a tunnel. A host that answers one leaves by the route its site's entry or the nodes setting gave it, and a call that goes
// on reads the new route for its next connection when that moves, so a host that holds such a call is ended when its route moves (`host-moves.ts`) and the call ends `unavailable`. A call is
// held from the moment it is taken, so one still waiting for its host to start is told of the move as well: the host it is then handed would start on the new route. No Electron.

export interface TunnelHolds {
  /**
   * The own host of `principal` begins to answer a call it was handed for a tunnel. The returned end is called when the call, or the stream it answers with, is over, and does nothing the second time.
   * `moved` is called once if the route of `principal`'s host moves while the call is held (`ended`), whether the host is answering it or the call still waits for the host to start: the call is then over.
   */
  readonly begin: (principal: string, moved?: () => void) => () => void
  /** Whether the own host of `principal` holds such a call now. */
  readonly holding: (principal: string) => boolean
  /** The route of every host `match` names moved: each call such a host holds is told (`begin`'s `moved`), whether or not a host is running for it yet. A call told stays held until its own end is called. */
  readonly ended: (match: (principal: string) => boolean) => void
  /** The host of `principal` is gone: the calls it held no longer count. */
  readonly clear: (principal: string) => void
}

export function createTunnelHolds (): TunnelHolds {
  const held = new Map<string, Map<symbol, (() => void) | undefined>>()
  return {
    begin: (principal, moved) => {
      const call = Symbol('call')
      const calls = held.get(principal) ?? new Map<symbol, (() => void) | undefined>()
      calls.set(call, moved)
      held.set(principal, calls)
      return () => {
        const open = held.get(principal)
        if (open === undefined || !open.delete(call)) return
        if (open.size === 0) held.delete(principal)
      }
    },
    holding: (principal) => held.has(principal),
    ended: (match) => {
      for (const [principal, calls] of [...held]) {
        if (!match(principal)) continue
        for (const [call, moved] of [...calls]) {
          // Told once: a call that heard of the move is not told again by the next.
          calls.set(call, undefined)
          try { moved?.() } catch { /* a call that cannot be told is over on its own end */ }
        }
      }
    },
    clear: (principal) => { held.delete(principal) }
  }
}

/** The holds of this process: the providers begin them, and the integration host ends the hosts that hold one when a route moves. */
export const TUNNEL_HOLDS: TunnelHolds = createTunnelHolds()
