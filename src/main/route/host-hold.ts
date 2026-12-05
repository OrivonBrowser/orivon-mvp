// The hold the route hub puts on the hosts of integrations while they are ended after the route they leave by moved (`RouteHub.holdHosts`): every connection such a host opens
// is refused, never sent by the new route, until each hold is released. Electron-free.

import { fail } from '../../broker/errors.js'
import type { Route, RouteProvider } from '../../broker/route/provider.js'

const HELD_PROVIDER: RouteProvider = {
  connect: async () => { throw fail('unreachable', 'the route of this integration moved and its host is being ended') }
}
/** The route of a host while a hold on it stands: it connects to nothing. */
export const HELD_ROUTE: Route = { provider: HELD_PROVIDER }

export interface HostHold {
  /** Whether a hold on the host of `principal` stands. */
  readonly held: (principal: string) => boolean
  /** Takes a hold on the hosts `match` names, and returns its release, which does nothing the second time. */
  readonly hold: (match: (principal: string) => boolean) => () => void
}

export function createHostHold (): HostHold {
  const holds = new Set<(principal: string) => boolean>()
  return {
    held: (principal) => [...holds].some((match) => match(principal)),
    hold: (match) => {
      // Its own entry, so that two holds by the same function are two.
      const entry = (principal: string): boolean => match(principal)
      holds.add(entry)
      return () => { holds.delete(entry) }
    }
  }
}
