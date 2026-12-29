// The tunnel the routes send the default through, as the Available networks popup reads it. The routes are published by a subsystem, so a read can come before them.

import type { SubsystemContext } from '../registry.js'
import type { NetworksEnv } from './networks-source.js'

/** The tunnel the routes send the default through and the tunnel integration that is active, as the popup reads them. */
export function tunnelSourceFor (ctx: Pick<SubsystemContext, 'routes'>): NonNullable<NetworksEnv['tunnel']> {
  return {
    defaultKind: () => ctx.routes?.defaultKind(),
    integrationName: () => ctx.routes?.activeTunnel()?.name,
    onChange: (listener) => ctx.routes?.onActiveTunnelChange(listener) ?? (() => {})
  }
}
