// What a move of the route an integration's own host leaves by does to the host that holds a call it was handed for a tunnel. A socket keeps the route it was opened on, and a call that goes on
// reads the new route for its next connection, so a host that answered a tunnelled call on the old route would open its next one on the new: direct, or by another tunnel. The host leaves instead,
// and the call it was answering ends `unavailable`. No Electron.

import type { Principal } from '../../broker/policy/principal.js'
import type { HostPool } from './host-pool.js'
import type { TunnelHolds } from './tunnel-holds.js'

export interface HostMovesDeps {
  /** The hosts the pool holds, and the way to put one to sleep at once. */
  readonly pool: Pick<HostPool, 'reading' | 'sleepAtOnce'>
  /** The calls the hosts hold that they were handed for a tunnel (`TUNNEL_HOLDS`). */
  readonly holds: Pick<TunnelHolds, 'holding' | 'clear' | 'ended'>
  /**
   * Hears of a move of the route some hosts leave by (`RouteService.onHostsMoved`): `match` says which principals it moved, `ends` which of them must leave (those that hold a call handed for a tunnel, or every one
   * that runs), and the answer settles once the hosts that must leave have, until when the route hub refuses what those hosts open. Returns the removal.
   */
  readonly onMoved: (listener: (match: (principal: string) => boolean, ends: 'holding' | 'running') => Promise<void>) => () => void
  /** A host that runs with Background execution starts again, on the route it has now. Never rejects. */
  readonly restart: (principal: Principal) => Promise<void>
  readonly log: (message: string) => void
}

/**
 * Ends the host of every integration whose route moved and that holds a call it was handed for a tunnel, and returns the removal. Every call such a host holds ends, one still waiting for the host to
 * start included, which the pool does not list: the host it is handed would start on the new route. A host that holds none keeps running: its sockets were ended, and what it opens next is no call's, unless the move ends every running host (`running`): a call such a host began carries the tunnel it was handed then, which the move made untrue, so it leaves too. A host that does not leave is said, and fails the answer: the hub then lets the route be the new one. Putting a host to sleep puts its instances on a tunnel to sleep with it, whose calls end
 * `unavailable` and are asked again.
 */
export function endHostsOnMove (deps: HostMovesDeps): () => void {
  return deps.onMoved(async (match, ends) => {
    const principals = [...new Set(deps.pool.reading().hosts.map((host) => host.principal).filter((principal) => match(principal) && (ends === 'running' || deps.holds.holding(principal))))]
    deps.holds.ended(match)
    const left = await Promise.allSettled(principals.map(async (principal) => {
      await deps.pool.sleepAtOnce(principal)
      return principal
    }))
    let stuck = 0
    for (const [at, result] of left.entries()) {
      if (result.status === 'fulfilled') {
        // The calls told of this move end with the host. A call taken while it was leaving is the next host's, and the next move ends that host.
        deps.holds.clear(result.value)
        // Once it has left: the new host waits for the old one, so nothing of the old route is carried over.
        void deps.restart(result.value) // orivon:floating-ok -- `restart` never rejects
        continue
      }
      stuck += 1
      deps.log(`[integration-host] ${principals[at] ?? 'a host'}: its route moved while it held a call for a tunnel, and its host did not leave: ${String(result.reason)}`)
    }
    if (stuck > 0) throw new Error(`${String(stuck)} host${stuck === 1 ? '' : 's'} holding a call for a tunnel did not leave`)
  })
}
