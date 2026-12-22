// The registry's side of the installed tunnels: which tunnel integrations are on, handed to the routes as the
// `ThirdPartyTunnels` they ask, and the check that lets `network.route.kind` be set to `integration` only while its tunnel is on. A private
// session sees the registry's copy, which holds the tunnel integrations the person allowed there and no others; one held to Nym
// has none. Must be listed after integrationsSubsystem and integrationHostSubsystem, and after routeSubsystem.
import type { Principal } from '../../broker/policy/principal.js'
import type { IntegrationTunnelEndpoint } from '../route/integration-tunnel-server.js'
import type { ActiveTunnel, InstalledTunnel, ThirdPartyTunnels } from '../route/third-party-tunnels.js'
import type { Subsystem } from '../registry.js'
import { followInstalledTunnels, tunnelKeyOf } from '../route/tunnel-keys.js'
import { installThirdPartyTunnelSeam } from '../dev/dev-third-party-tunnel.js'
import { useChoiceCheck } from '../settings/schema.js'
import { BROWSER_SCOPE, entriesOf } from '../../integrations/registry-model.js'
import { activeInstalledTunnel } from './builtins/tunnels.js'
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

/** The active tunnel integration of `integrations`, with the name the person reads for it. */
export function activeTunnelOf (integrations: Pick<IntegrationsService, 'entries'>): ActiveTunnel | undefined {
  const row = activeInstalledTunnel(integrations.entries())
  return row?.principal === undefined ? undefined : { principal: row.principal, name: row.name }
}

/** Every installed tunnel integration that is not switched off, the one chosen for the whole browser first. */
export function installedTunnelsOf (integrations: Pick<IntegrationsService, 'entries'>): readonly InstalledTunnel[] {
  const chosen = activeTunnelOf(integrations)?.principal
  return entriesOf(integrations.entries(), 'tunnel', BROWSER_SCOPE)
    .flatMap((row): InstalledTunnel[] => row.builtIn || row.state === 'off' || row.principal === undefined ? [] : [{ principal: row.principal, name: row.name, key: tunnelKeyOf(row.principal), ...(row.principal === chosen ? { chosen: true } : {}) }])
    .sort((a, b) => Number(b.chosen ?? false) - Number(a.chosen ?? false))
}

export function thirdPartyTunnelsOf (integrations: Pick<IntegrationsService, 'entries' | 'onChange' | 'grants'>, servers: TunnelServers | undefined, log: (message: string) => void = () => {}): ThirdPartyTunnels {
  return {
    on: () => installedTunnelsOf(integrations),
    endpoint: async (principal) => {
      if (servers === undefined) throw new Error('the tunnel integration cannot be started')
      return await servers.endpoint(principal)
    },
    onChange: (listener) => {
      const changed = (): void => {
        // A tunnel that is no longer on carries nothing: its server, and the connections through it, end.
        const on = new Set(installedTunnelsOf(integrations).map((tunnel) => tunnel.principal))
        servers?.stopWhere((principal) => !on.has(principal)).catch((error: unknown) => { log(`stopping the server of a tunnel integration that is no longer on failed: ${String(error)}`) })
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
      const tunnels = integrations === undefined || ctx.privateTunnel === 'nym'
        ? NO_THIRD_PARTY_TUNNELS
        : thirdPartyTunnelsOf(integrations, ctx.integrationHost?.tunnels, (message) => { console.warn(`[third-party-tunnel] ${message}`) })
      stopCheck = useChoiceCheck('network.route.kind', (value) => value !== 'integration' || routes.activeTunnel() !== undefined)
      followInstalledTunnels(() => integrations?.entries().flatMap((row) => row.type === 'tunnel' && row.principal !== undefined ? [row.principal] : []) ?? [])
      routes.followThirdPartyTunnels(tunnels)
      if (integrations !== undefined) installThirdPartyTunnelSeam(integrations, routes)
    },
    beforeQuit: async () => { stopCheck?.() }
  }
}

export const thirdPartyTunnelSubsystem: Subsystem = createThirdPartyTunnelSubsystem()
