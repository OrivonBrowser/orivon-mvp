// Wires the providers of page-hosted integrations: one channel hub over the integration host's pool, the broker's doors for an
// integration's principal and the router, and the factory the registry's table asks for the provider of an installed row.
import { moduleCodeOf } from '../../broker/policy/standard-code.js'
import { providesOf, usesOf } from '../../integrations/dependency-graph.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import { effectiveHosting } from '../../loader/manifest/integrations.js'
import { createChannelHub } from '../integration-host/channel-hub.js'
import type { ChannelHub } from '../integration-host/channel-hub.js'
import type { StandardRegistryView } from '../../standards/registry.js'
import type { SubsystemContext } from '../registry.js'
import { createIntegrationProvider } from './integration-provider.js'
import type { CodeProvider } from './standard-router.js'
import type { StandardsService } from './standards-service.js'

export interface HostedProviders {
  /** The provider of an installed row that runs as a page, or undefined for any other row. */
  readonly providerFor: (entry: IntegrationEntry) => CodeProvider | undefined
  readonly hub: ChannelHub
}

const hubs = new WeakMap<StandardsService, ChannelHub>()

/** The channels of the hosts started for `standards`: an install tests a node through one, and a test build asks a host directly rather than through the router. */
export const hostedChannelsOf = (standards: StandardsService): Pick<ChannelHub, 'channelFor' | 'expecting'> | undefined => hubs.get(standards)

/** For each module code a declaration provides, the groups of functions the codes it names cover: a profile covers fewer than its module. */
function groupsProvided (provided: readonly string[], view: Pick<StandardRegistryView, 'groupsFor'>): Readonly<Record<string, readonly string[]>> {
  const byModule = new Map<string, Set<string>>()
  for (const code of provided) {
    const module = moduleCodeOf(code)
    if (module === undefined) continue
    const groups = byModule.get(module) ?? new Set<string>()
    for (const group of view.groupsFor(code)) groups.add(group)
    byModule.set(module, groups)
  }
  return Object.fromEntries([...byModule].map(([module, groups]) => [module, [...groups]]))
}

/** What a page-hosted integration's provider is wired from: everything is read when used, so the order the subsystems start in does not matter. */
export function createHostedProviders (ctx: SubsystemContext, standards: StandardsService, log: (message: string) => void = (message) => { console.warn(message) }): HostedProviders {
  const rows = (principal: string): readonly IntegrationEntry[] => (ctx.integrations?.entries() ?? []).filter((entry) => !entry.builtIn && entry.principal === principal)
  const hub = createChannelHub({
    start: async (principal) => ctx.integrationHost === undefined ? { ok: false, reason: 'unknown' } : await ctx.integrationHost.start(principal),
    principalOfPort: (port) => ctx.integrationHost?.principalOfPort(port),
    broker: () => ctx.broker?.use,
    router: () => standards.useRouter,
    declared: (principal) => {
      const declaration = rows(principal)[0]?.declaration
      return declaration === undefined ? undefined : { provides: providesOf(declaration), uses: usesOf(declaration).map((use) => use.code) }
    },
    registry: standards.view,
    strike: (principal, reason) => { log(`[integration-host] ${principal}: ${reason}`) },
    log
  })
  hubs.set(standards, hub)
  ctx.integrationHost?.onFork(hub.attach)
  return {
    hub,
    providerFor (entry) {
      const { declaration, principal } = entry
      if (principal === undefined || declaration === undefined || effectiveHosting(declaration) !== 'page') return undefined
      const provided = providesOf(declaration)
      const codes = [...new Set(provided.flatMap((code) => moduleCodeOf(code) ?? []))]
      if (codes.length === 0) return undefined
      return createIntegrationProvider({
        principal,
        name: entry.name,
        where: `a hidden page of ${entry.origin === undefined ? 'its site' : new URL(entry.origin).host}`,
        codes,
        groups: groupsProvided(provided, standards.view),
        channelFor: hub.channelFor,
        partiesOf: (context) => standards.router.partiesOf(context),
        registry: standards.view,
        strike: (who, reason) => { log(`[integration-host] ${who}: ${reason}`) }
      })
    }
  }
}
