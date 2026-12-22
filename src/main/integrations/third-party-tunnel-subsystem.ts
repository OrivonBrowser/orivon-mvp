// The registry's side of the third-party tunnel: which installed tunnel integrations are on, handed to the routes as the
// `ThirdPartyTunnels` they ask, and the check that lets `network.route.kind` be set to `integration` only while one is. A private
// session sees the registry's copy, which holds the tunnel integrations the person allowed there and no others; one held to Nym
// has none. Must be listed after integrationsSubsystem and integrationHostSubsystem, and after routeSubsystem.
import type { Principal } from '../../broker/policy/principal.js'
import type { IntegrationTunnelEndpoint } from '../route/integration-tunnel-server.js'
import type { InstalledTunnel, ThirdPartyTunnels } from '../route/third-party-tunnels.js'
import type { Subsystem } from '../registry.js'
import { SHARED_INSTALLED_KEY, followInstalledTunnels, tunnelKeyOf } from '../route/tunnel-keys.js'
import { installThirdPartyTunnelSeam } from '../dev/dev-third-party-tunnel.js'
import { useChoiceCheck } from '../settings/schema.js'
import { installedTunnelsOn } from './builtins/tunnels.js'
import type { IntegrationsService } from './integrations-service.js'

/** The servers of the tunnel integrations, as the host pool keeps them. */
export interface TunnelServers {
  endpoint: (principal: Principal) => Promise<IntegrationTunnelEndpoint>
  /** Closes the server of every integration `stopped` answers true for, with the connections it carries. */
  stopWhere: (stopped: (principal: Principal) => boolean) => Promise<void>
}

/** No tunnel integration: a private window held to Nym, or a process whose registry did not start. */
export const NO_THIRD_PARTY_TUNNELS: ThirdPartyTunnels = {
  on: () => [],
  endpoint: async () => { throw new Error('no tunnel integration is available here') },
  onChange: () => () => {}
}

/** The installed tunnel integrations that are on, the one under the shared key first. */
export function tunnelsOnOf (integrations: Pick<IntegrationsService, 'entries'>): readonly InstalledTunnel[] {
  const on = installedTunnelsOn(integrations.entries()).flatMap((row) => row.principal === undefined ? [] : [{ principal: row.principal, name: row.name, key: tunnelKeyOf(row.principal) }])
  return on.sort((a, b) => Number(b.key === SHARED_INSTALLED_KEY) - Number(a.key === SHARED_INSTALLED_KEY))
}

export function thirdPartyTunnelsOf (integrations: Pick<IntegrationsService, 'entries' | 'onChange' | 'grants'>, servers: TunnelServers | undefined, log: (message: string) => void = () => {}): ThirdPartyTunnels {
  return {
    on: () => tunnelsOnOf(integrations),
    endpoint: async (principal) => {
      if (servers === undefined) throw new Error('the tunnel integration cannot be started')
      return await servers.endpoint(principal)
    },
    installed: (principal) => integrations.entries().some((row) => row.principal === principal),
    onChange: (listener) => {
      const changed = (): void => {
        // A tunnel that is not on carries nothing: its server, and the connections through it, end with that.
        const on = new Set(tunnelsOnOf(integrations).map((tunnel) => tunnel.principal))
        servers?.stopWhere((principal) => !on.has(principal)).catch((error: unknown) => { log(`stopping the server of a tunnel integration that is not on failed: ${String(error)}`) })
        listener()
      }
      const stopRows = integrations.onChange(changed)
      const stopGrants = integrations.grants.onChange(changed)
      return () => { stopRows(); stopGrants() }
    }
  }
}

export function createThirdPartyTunnelSubsystem (): Subsystem {
  let stopCheck: (() => void) | undefined
  return {
    name: 'third-party-tunnel',
    afterReady: (ctx) => {
      const { routes, integrations } = ctx
      if (routes === undefined) return
      const found = integrations === undefined
        ? NO_THIRD_PARTY_TUNNELS
        : thirdPartyTunnelsOf(integrations, ctx.integrationHost?.tunnels, (message) => { console.warn(`[third-party-tunnel] ${message}`) })
      // A window held to a tunnel is offered that one and no other.
      const held = ctx.privateTunnel
      const tunnels = held === null ? found : { ...found, on: () => found.on().filter((tunnel) => tunnel.key === held) }
      stopCheck = useChoiceCheck('network.route.kind', (value) => value !== 'integration' || tunnels.on().length > 0)
      followInstalledTunnels(() => integrations?.entries().flatMap((row) => row.type === 'tunnel' && row.principal !== undefined ? [row.principal] : []) ?? [])
      routes.followThirdPartyTunnels(tunnels)
      if (integrations !== undefined) installThirdPartyTunnelSeam(integrations, routes)
    },
    beforeQuit: async () => { stopCheck?.() }
  }
}

export const thirdPartyTunnelSubsystem: Subsystem = createThirdPartyTunnelSubsystem()
