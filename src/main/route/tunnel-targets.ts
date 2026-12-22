// The route target of each tunnel an installed integration supplies. It names no address, because a tunnel's server listens on a new port at each
// start, and it is one per tunnel, so that a table that keeps a provider per target never hands one tunnel's to another.

import type { RouteTarget } from '../../broker/route/table.js'
import type { TunnelKind } from './route-state.js'

const SUFFIX = '.integration-tunnel.invalid'

export function tunnelTarget (key: TunnelKind): RouteTarget {
  return { host: `${key}${SUFFIX}`, port: 0 }
}

/** The key of the tunnel `target` stands for, or undefined for a target that is an address. */
export function tunnelKeyOfTarget (target: RouteTarget): TunnelKind | undefined {
  return target.port === 0 && target.host.endsWith(SUFFIX) ? target.host.slice(0, -SUFFIX.length) : undefined
}
