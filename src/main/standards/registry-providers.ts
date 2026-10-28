// The providers of a code as the person's registry of integrations puts them: the rows that are on, in the person's order,
// each answered by the provider bound to it. It sits in charge of `ProviderBook.providersFor`, so the router and the
// consent facts read one order. Plain TypeScript over the registry's rows.
import type { Principal } from '../../broker/policy/principal.js'
import { formatStandardCode, parseStandardCode } from '../../broker/policy/standard-code.js'
import { entryProvides } from '../../integrations/dependency-graph.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import type { IntegrationsService } from '../integrations/integrations-service.js'
import type { CodeProvider, ProviderTable } from './standard-router.js'

export interface RegistryProviders extends ProviderTable {
  /** Makes the provider `providerId` the one that answers for the row `entryId`. Returns the removal. */
  bind (entryId: string, providerId: string): () => void
}

export interface RegistryProvidersOptions {
  readonly integrations: Pick<IntegrationsService, 'entries' | 'grants' | 'revocationOf'>
  /** The providers added for a module code (`ProviderBook.held`): those a row answers through, and those no row stands for. */
  readonly held: (code: string) => readonly CodeProvider[]
  readonly coreFor: (code: string) => readonly CodeProvider[]
}

/** The code a provided code belongs to: the module's, without the profile a row may list. */
function moduleOf (code: string): string | undefined {
  const parsed = parseStandardCode(code)
  if (parsed === null) return undefined
  return formatStandardCode({ name: parsed.name, major: parsed.major, minor: parsed.minor, ...(parsed.definer === undefined ? {} : { definer: parsed.definer }) })
}

/** A row that serves one namespace or record type answers only for it, whatever else its provider serves. */
function restrictedTo (entry: IntegrationEntry, provider: CodeProvider): CodeProvider {
  if (entry.type !== 'name-resolution' && entry.type !== 'data-gathering') return provider
  return { id: provider.id, name: provider.name, where: provider.where, codes: provider.codes, keys: [entry.key], call: (code, fn, args, context) => provider.call(code, fn, args, context) }
}

export function createRegistryProviders ({ integrations, held, coreFor }: RegistryProvidersOptions): RegistryProviders {
  const bound = new Map<string, string>()

  /**
   * The rows that are on, that stand for a provider and provide the module code, in the person's order. Ask rows answer no call:
   * asking belongs to loading. A row Orivon turned off answers none, whatever state it is read in.
   */
  function rowsFor (code: string): IntegrationEntry[] {
    return integrations.entries()
      .filter((entry) => entry.state === 'on' && bound.has(entry.id) && integrations.revocationOf(entry) === undefined && entryProvides(entry).some((provided) => moduleOf(provided) === code))
      .sort((a, b) => a.order - b.order)
  }

  function overrideFor (caller: Principal | undefined, code: string): string | undefined {
    if (caller === undefined) return undefined
    const overrides = integrations.grants.get(caller)?.providerOverrides
    return overrides === undefined ? undefined : Object.entries(overrides).find(([overridden]) => moduleOf(overridden) === code)?.[1]
  }

  return {
    bind (entryId, providerId) {
      bound.set(entryId, providerId)
      return () => { if (bound.get(entryId) === providerId) bound.delete(entryId) }
    },
    providersFor (code, caller) {
      const available = held(code)
      const answering = rowsFor(code).flatMap((entry) => {
        const provider = available.find((candidate) => candidate.id === bound.get(entry.id))
        return provider === undefined ? [] : [{ entry, provider: restrictedTo(entry, provider) }]
      })
      // A row an integration named for its own calls answers them alone; one that is off or gone leaves the person's order.
      const chosen = overrideFor(caller, code)
      const own = chosen === undefined ? undefined : answering.find(({ entry }) => entry.id === chosen)
      if (own !== undefined) return [own.provider]
      const governed = new Set(bound.values())
      return [...answering.map(({ provider }) => provider), ...available.filter((provider) => !governed.has(provider.id))]
    },
    coreFor
  }
}
