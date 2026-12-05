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
  /**
   * The route of every host `match` names moved: each call such a host holds is told (`begin`'s `moved`), whether or not a host is running for it yet. A call told stays held until its own end is called, which
   * every call does in its own `finally`, or until `clear` says the host it was told for is gone.
   */
  readonly ended: (match: (principal: string) => boolean) => void
  /** The host of `principal` is gone: the calls `ended` told of its move no longer count. A call begun since was not told, belongs to the host that comes next, and stays held. */
  readonly clear: (principal: string) => void
}

/** A call held for a tunnel: what it is told when its host's route moves, and whether it has been. */
interface Held { readonly moved: (() => void) | undefined, told: boolean }

export function createTunnelHolds (): TunnelHolds {
  const held = new Map<string, Map<symbol, Held>>()
  return {
    begin: (principal, moved) => {
      const call = Symbol('call')
      const calls = held.get(principal) ?? new Map<symbol, Held>()
      calls.set(call, { moved, told: false })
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
        for (const call of [...calls.values()]) {
          // Told once: a call that heard of the move is not told again by the next.
          if (call.told) continue
          call.told = true
          try { call.moved?.() } catch { /* a call that cannot be told is over on its own end */ }
        }
      }
    },
    clear: (principal) => {
      const calls = held.get(principal)
      if (calls === undefined) return
      for (const [call, state] of [...calls]) if (state.told) calls.delete(call)
      if (calls.size === 0) held.delete(principal)
    }
  }
}

/** The holds of this process: the providers begin them, and the integration host ends the hosts that hold one when a route moves. */
export const TUNNEL_HOLDS: TunnelHolds = createTunnelHolds()
