// Wires the providers of integrations that run in a host of their own, as a page or as a component: one channel hub over the
// integration host's pool, the broker's doors for an integration's principal and the router, and the factory the registry's table
// asks for the provider of an installed row.
import { moduleCodeOf } from '../../broker/policy/standard-code.js'
import { hostCodesOf, providesOf, usesOf } from '../../integrations/dependency-graph.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import { effectiveHosting } from '../../loader/manifest/integrations.js'
import { createChannelHub } from '../integration-host/channel-hub.js'
import type { ChannelHub } from '../integration-host/channel-hub.js'
import { integrationNotOff } from '../integration-host/integration-off.js'
import type { StandardRegistryView } from '../../standards/registry.js'
import type { SubsystemContext } from '../registry.js'
import { accountDoor } from '../wallet/account-door-seat.js'
import { createIntegrationProvider } from './integration-provider.js'
import type { CodeProvider } from './standard-router.js'
import type { StandardsService } from './standards-service.js'

export interface HostedProviders {
  /** The provider of an installed row that runs as a page or a component in its own host, or undefined for any other row. */
  readonly providerFor: (entry: IntegrationEntry) => CodeProvider | undefined
  readonly hub: ChannelHub
}

const hubs = new WeakMap<StandardsService, ChannelHub>()

/** The channels of the hosts started for `standards`: an install tests a node through one, and a test build asks a host directly rather than through the router. */
export const hostedChannelsOf = (standards: StandardsService): Pick<ChannelHub, 'channelFor' | 'expecting'> | undefined => hubs.get(standards)

/** For each module code a declaration provides, the groups of functions the codes it names cover: a profile covers fewer than its module. */
export function groupsProvided (provided: readonly string[], view: Pick<StandardRegistryView, 'groupsFor'>): Readonly<Record<string, readonly string[]>> {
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

/** What the provider of an integration that runs in a host of its own is wired from: everything is read when used, so the order the subsystems start in does not matter. */
export function createHostedProviders (ctx: SubsystemContext, standards: StandardsService, log: (message: string) => void = (message) => { console.warn(message) }): HostedProviders {
  const rows = (principal: string): readonly IntegrationEntry[] => (ctx.integrations?.entries() ?? []).filter((entry) => !entry.builtIn && entry.principal === principal)
  // What an integration did that the standard does not allow counts against it; the hosts' lifetime is published after the standards, so it is read here.
  const strike = (principal: string, reason: string): void => {
    const lifetime = ctx.integrationHost?.lifetime
    if (lifetime === undefined) log(`[integration-host] ${principal}: ${reason}`)
    else lifetime.strike(principal, 'malformed', reason)
  }
  const hub = createChannelHub({
    start: async (principal) => ctx.integrationHost === undefined ? { ok: false, reason: 'unknown' } : await ctx.integrationHost.start(principal),
    principalOfPort: (port) => ctx.integrationHost?.principalOfPort(port),
    broker: () => ctx.broker?.use,
    router: () => standards.useRouter,
    declared: (principal) => {
      const declaration = rows(principal)[0]?.declaration
      // An integration its site runs for itself has no row: what it declares is what the site's files held when its host started.
      return declaration === undefined ? ctx.onTheFly?.declaredOf(principal) : { provides: hostCodesOf(declaration), uses: usesOf(declaration).map((use) => use.code) }
    },
    registry: standards.view,
    mayRun: (principal) => integrationNotOff(ctx.integrations?.entries() ?? [], principal),
    strike: (principal, reason) => { strike(principal, reason) },
    backgroundEnded: (principal, failure) => { ctx.integrationHost?.lifetime.backgroundEnded(principal, failure) },
    accountDoor,
    log
  })
  hubs.set(standards, hub)
  ctx.integrationHost?.onFork(hub.attach)
  // What a component's host document is to provide: the functions of the groups the browser does not answer itself.
  ctx.integrationHost?.functionsFrom((code) => {
    const own = (standards.view.describe(code)?.groups ?? []).filter((group) => !group.coreAnswered).map((group) => group.id)
    return standards.view.functionsFor(code, own)
  })
  return {
    hub,
    providerFor (entry) {
      const { declaration, principal } = entry
      const hosting = declaration === undefined ? undefined : effectiveHosting(declaration)
      if (principal === undefined || declaration === undefined || (hosting !== 'page' && hosting !== 'component')) return undefined
      // A Crypto and an Address list never answer a site: the wallet answers it, and asks them through their channel.
      if (declaration.type === 'crypto' || declaration.type === 'address-list') return undefined
      const provided = providesOf(declaration)
      const codes = [...new Set(provided.flatMap((code) => moduleCodeOf(code) ?? []))]
      if (codes.length === 0) return undefined
      return createIntegrationProvider({
        principal,
        name: entry.name,
        where: `${hosting === 'component' ? 'a hidden program of' : 'a hidden page of'} ${entry.origin === undefined ? 'its site' : new URL(entry.origin).host}`,
        codes,
        groups: groupsProvided(provided, standards.view),
        channelFor: hub.channelFor,
        partiesOf: (context) => standards.router.partiesOf(context),
        registry: standards.view,
        strike: (who, reason) => { strike(who, reason) }
      })
    }
  }
}
