// The facts the tunnels of `route-domain.ts` are described from, read from the live browser: the registry's rows with their health and their hosts' connections, the two settings, and the
// state of the tunnel the build runs itself. Read at each ask, so a fact that is not there yet (the routes, the hosts) reads as nothing.
import type { SubsystemContext } from '../registry.js'
import type { ShellServices } from '../shell/shell-services.js'
import type { NymState } from './nym-status.js'
import type { TunnelFacts } from './route-domain.js'
import { defaultTunnelOfBuild } from './tunnel-keys.js'
import type { TunnelState } from './tunnel-view.js'

const BUILT_IN_STATE: Readonly<Record<NymState['state'], TunnelState>> = { off: 'idle', idle: 'idle', connecting: 'connecting', ready: 'ready', failed: 'failing', unavailable: 'off' }

export function tunnelFactsFor (ctx: Pick<SubsystemContext, 'integrations' | 'integrationHealth' | 'integrationHost' | 'routes'>, settings: ShellServices['settings']): TunnelFacts {
  return {
    rows: () => ctx.integrations?.entries() ?? [],
    healthOf: (row) => ctx.integrationHealth?.healthOf(row) ?? { status: 'working' },
    proxy: () => settings.get('network.route.proxy'),
    kind: () => settings.get('network.route.kind'),
    connections: (principal) => ctx.integrationHost?.tunnelConnections(principal) ?? 0,
    builtIn: (key) => {
      const nym = ctx.routes?.nym
      if (key !== defaultTunnelOfBuild() || nym === undefined) return undefined
      const state = nym.state()
      return { state: BUILT_IN_STATE[state.state], ...('reason' in state && state.reason !== undefined ? { reason: state.reason } : {}), connections: nym.tunnels().ready }
    }
  }
}
