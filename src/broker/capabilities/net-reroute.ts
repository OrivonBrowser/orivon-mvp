// The way a call goes is fixed when it is made: the way of the page or process that makes it (`CallWay`), which its socket keeps.
// The route of that way can still change under it (the person gives a website a tunnel, or the tunnel another address). What was
// opened on the route before is closed then (`HandleTable.dropRerouted`), and what is still being opened is refused.

import { fail } from '../errors.js'
import { integrationOfHost } from '../policy/principal.js'
import type { CallWay, Route, RouteFor } from '../route/provider.js'

export interface OpenedOn {
  readonly key: string
  readonly way: CallWay | undefined
  /** The route the socket was opened through; undefined when it was opened directly. */
  readonly route: Route | undefined
  /** Set for a socket that carries nothing once its route is gone (a routed UDP socket): it then counts as moved. A tunnelled stream works on, no less private than it was promised. */
  readonly endsWithRoute?: boolean
}

/**
 * Whether what was opened as `opened` is still on the route its call would take now, told by the route's provider. Undefined for
 * the host of an integration, which is no page: what moves its route ends its sockets (`Broker.revokeIntegrations`).
 */
export function sameWay (routeFor: RouteFor | undefined, { key, way, route, endsWithRoute = false }: OpenedOn): (() => boolean) | undefined {
  if (integrationOfHost(key) !== null) return undefined
  return () => {
    const now = routeFor?.(key, way)
    return now === undefined ? route === undefined || !endsWithRoute : now.provider === route?.provider
  }
}

/** Asked before a name is looked up and before a connection is made: a call that waited for its turn may find its route changed. */
export function assertSameWay (stillRouted: (() => boolean) | undefined): void {
  if (stillRouted?.() === false) throw fail('revoked', 'the way this origin reaches the network changed before the call was carried out')
}
