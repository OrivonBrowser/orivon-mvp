// The hold the route hub puts on the hosts of network nodes while they are ended after the route they leave by moved (`RouteHub.holdNodeHosts`): every connection such a host
// opens is refused, never sent by the new route, until each hold is released. Electron-free.

import { fail } from '../../broker/errors.js'
import type { Route, RouteProvider } from '../../broker/route/provider.js'

const HELD_PROVIDER: RouteProvider = {
  connect: async () => { throw fail('unreachable', 'the route of this network node moved and its host is being ended') }
}
/** The route of a node's host while a hold stands: it connects to nothing. */
export const HELD_ROUTE: Route = { provider: HELD_PROVIDER }

export interface NodeHold {
  /** Whether any hold stands. */
  readonly held: () => boolean
  /** Takes a hold, and returns its release, which does nothing the second time. */
  readonly hold: () => () => void
}

export function createNodeHold (): NodeHold {
  let holds = 0
  return {
    held: () => holds > 0,
    hold: () => {
      holds += 1
      let released = false
      return () => {
        if (released) return
        released = true
        holds -= 1
      }
    }
  }
}
