// What a move of the route a network node's host leaves by does to its host. A socket keeps the route it was opened on, and a call that goes on reads the new route for its next connection, so a
// host that answered a call on the old route would open its next one on the new: direct, or by another tunnel. The host leaves instead, and the call it was answering ends `unavailable`. No Electron.

import type { Principal } from '../../broker/policy/principal.js'
import type { HostPool } from './host-pool.js'

export interface NodeHostMovesDeps {
  /** The hosts the pool holds, and the way to put one to sleep at once: a host still starting counts, since it opens its connections by the route it finds when its document runs. */
  readonly pool: Pick<HostPool, 'reading' | 'sleepAtOnce'>
  /**
   * Hears of a move of the route the nodes' hosts leave by (`RouteService.onNodeHostsMoved`): `match` says which principals are node hosts, and the answer settles once their hosts have left,
   * until when the route hub refuses what a node's host opens. Returns the removal.
   */
  readonly onMoved: (listener: (match: (principal: string) => boolean) => Promise<void>) => () => void
  /** A host that runs with Background execution starts again, on the route the setting now gives. Never rejects. */
  readonly restart: (principal: Principal) => Promise<void>
  readonly log: (message: string) => void
}

/** Ends the hosts of the network nodes when their route moves, and returns the removal. A host that does not leave is said, and fails the answer: the hub then lets the route be the new one. */
export function endNodeHostsOnMove (deps: NodeHostMovesDeps): () => void {
  return deps.onMoved(async (match) => {
    const principals = [...new Set(deps.pool.reading().hosts.map((host) => host.principal).filter(match))]
    const left = await Promise.allSettled(principals.map(async (principal) => {
      await deps.pool.sleepAtOnce(principal)
      return principal
    }))
    let stuck = 0
    for (const [at, result] of left.entries()) {
      if (result.status === 'fulfilled') {
        // Once it has left: the new host waits for the old one, so nothing of the old route is carried over.
        void deps.restart(result.value) // orivon:floating-ok -- `restart` never rejects
        continue
      }
      stuck += 1
      deps.log(`[integration-host] ${principals[at] ?? 'a host'}: the route of the network nodes moved and its host did not leave: ${String(result.reason)}`)
    }
    if (stuck > 0) throw new Error(`${String(stuck)} host${stuck === 1 ? '' : 's'} of network nodes did not leave`)
  })
}
