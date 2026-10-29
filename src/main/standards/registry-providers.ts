// The providers of a code as the person's registry of integrations puts them: the rows that are on, in the person's order,
// each answered by the provider bound to it. It sits in charge of `ProviderBook.providersFor`, so the router and the
// consent facts read one order. Plain TypeScript over the registry's rows.
import type { Principal } from '../../broker/policy/principal.js'
import { moduleCodeOf as moduleOf } from '../../broker/policy/standard-code.js'
import { entryProvides } from '../../integrations/dependency-graph.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import { integrationSourceName } from '../../protocols/resolution/records.js'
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
  /**
   * The provider of an installed row whose integration runs as a page or a component in its own host, or undefined for any other row. It is asked
   * for each row each time the order is read, and the answer is kept while the row's pinned declaration is the same.
   */
  readonly hosted?: (entry: IntegrationEntry) => CodeProvider | undefined
}

/** A name an installed resolver gave is never proven, and says who gave it by the name of its row, whatever the resolver wrote in its reply. */
function unprovenBy (entry: IntegrationEntry, result: unknown): unknown {
  if (typeof result !== 'object' || result === null || Array.isArray(result)) return result
  return { ...result, provenance: { by: integrationSourceName(entry.name), proven: false } }
}

/** A row that serves one namespace or record type answers only for it, whatever else its provider serves. */
function restrictedTo (entry: IntegrationEntry, provider: CodeProvider): CodeProvider {
  if (entry.type !== 'name-resolution' && entry.type !== 'data-gathering') return provider
  const names = entry.type === 'name-resolution' && !entry.builtIn
  return {
    id: provider.id,
    name: provider.name,
    where: provider.where,
    codes: provider.codes,
    keys: [entry.key],
    call: async (code, fn, args, context) => {
      const result = await provider.call(code, fn, args, context)
      return names && moduleOf(code) === 'NAMES_0_1' && fn === 'resolve' ? unprovenBy(entry, result) : result
    }
  }
}

export function createRegistryProviders ({ integrations, held, coreFor, hosted }: RegistryProvidersOptions): RegistryProviders {
  const bound = new Map<string, string>()
  const hostedKept = new Map<string, { readonly hash: string | undefined, readonly provider: CodeProvider | undefined }>()

  /** The provider of a hosted row, made once for the declaration the person accepted: an update the person accepted makes a new one. */
  function hostedFor (entry: IntegrationEntry): CodeProvider | undefined {
    if (hosted === undefined || entry.builtIn || entry.principal === undefined) return undefined
    const kept = hostedKept.get(entry.principal)
    if (kept !== undefined && kept.hash === entry.declarationHash) return kept.provider
    const provider = hosted(entry)
    hostedKept.set(entry.principal, { hash: entry.declarationHash, provider })
    return provider
  }

  /**
   * The rows that are on, that stand for a provider and provide the module code, in the person's order. Ask rows answer no call:
   * asking belongs to loading. A row Orivon turned off answers none, whatever state it is read in.
   */
  function rowsFor (code: string): IntegrationEntry[] {
    return integrations.entries()
      .filter((entry) => entry.state === 'on' && (bound.has(entry.id) || hostedFor(entry) !== undefined) && integrations.revocationOf(entry) === undefined && entryProvides(entry).some((provided) => moduleOf(provided) === code))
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
      const taken = new Set<string>()
      const answering = rowsFor(code).flatMap((entry) => {
        const hostedProvider = hostedFor(entry)
        // A declaration with several rows answers once for each key it serves, not once for each row.
        if (hostedProvider !== undefined) {
          const once = `${hostedProvider.id}\n${entry.type === 'name-resolution' || entry.type === 'data-gathering' ? entry.key : ''}`
          if (taken.has(once)) return []
          taken.add(once)
        }
        const provider = hostedProvider ?? available.find((candidate) => candidate.id === bound.get(entry.id))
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
