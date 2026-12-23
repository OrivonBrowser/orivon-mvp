// The providers of a code as the person's registry of integrations puts them: the rows that are on, in the person's order,
// each answered by the provider bound to it. It sits in charge of `ProviderBook.providersFor`, so the router and the
// consent facts read one order. Plain TypeScript over the registry's rows.
import { fail } from '../../broker/errors.js'
import type { Principal } from '../../broker/policy/principal.js'
import { moduleCodeOf as moduleOf } from '../../broker/policy/standard-code.js'
import { entryProvides } from '../../integrations/dependency-graph.js'
import { GROUP_BY_TYPE } from '../../integrations/registry-model.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import { integrationSourceName } from '../../protocols/resolution/records.js'
import { isStreamResult } from '../../standards/module-format.js'
import type { StandardRegistryView } from '../../standards/registry.js'
import type { IntegrationsService } from '../integrations/integrations-service.js'
import { noteRefusedCall } from './answer-form-notes.js'
import { answersAlone, hasAloneFunction } from './call-rules.js'
import { liveRegistry } from './live-registry.js'
import type { LiveRegistry } from './live-registry.js'
import type { CodeProvider, ProviderTable } from './standard-router.js'

/** The code the verifier loads a site through when a source that runs as a page serves it. */
const LOAD_CODE = 'DATA_GATHERING_0_1'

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
   * for each row each time the order is read, and the answer is kept while the row's pinned declaration is the same and the registry of standards is unchanged.
   */
  readonly hosted?: (entry: IntegrationEntry) => CodeProvider | undefined
  /**
   * The id of the provider that answers for an installed row whose code the browser answers itself, over what the row provides (the wallet,
   * for a Crypto): the row decides who is active, and that provider reads the row's integration when it answers. The provider is the row's, so it is never also asked as one no row governs. Undefined for any other row.
   */
  readonly shared?: (entry: IntegrationEntry) => string | undefined
  /**
   * Whether the integration behind a principal is left out of the order now because it keeps failing. In a group that tries its rows in
   * the person's order the row is passed over; in a group with one active row the built-in beside it answers instead, or nothing does.
   */
  readonly skip?: (principal: Principal) => boolean
  /**
   * The providers a caller is given for a module code that no row or provider of the browser answers, such as the integration a site
   * runs for itself alone. `wide` says whether the browser has a provider for the key (a namespace or record type) or, with none, for
   * the code, in any state of health. Asked at every read; a caller outside an entry's scope is given none.
   */
  readonly scoped?: (code: string, caller: Principal | undefined, wide: (key: string | undefined) => boolean) => readonly CodeProvider[]
  /** Tells of each standard installed or removed, at which the hosted providers are made again: what one answers of a code is read from the registry as it is made. The process's one registry when left out. */
  readonly changes?: Pick<LiveRegistry, 'onChange'>
  /** The registry of modules a call is read against, to tell a name resolver's answer that says who gave it. The process's one registry when left out. */
  readonly registry?: Pick<StandardRegistryView, 'lookup'>
}

/**
 * A name an installed resolver gave says who gave it by the name of its row, whatever the resolver wrote in its reply. Whether it was proven, and at which block, is the
 * resolver's word and is passed on as it gave it: unproven when it says nothing or when its block is not a safe whole number. The level shown beside what it serves is what
 * the person judges that word by.
 */
function sourcedBy (entry: IntegrationEntry, result: unknown): unknown {
  if (typeof result !== 'object' || result === null || Array.isArray(result)) return result
  const given = (result as { readonly provenance?: unknown }).provenance
  const { proven, block } = typeof given === 'object' && given !== null ? given as { readonly proven?: unknown, readonly block?: unknown } : {}
  const whole = typeof block === 'number' && Number.isSafeInteger(block) && block >= 0
  return { ...result, provenance: { by: integrationSourceName(entry.name), proven: proven === true && (block === undefined || whole), ...(whole && { block }) } }
}

/**
 * Whether `fn` of `code` is a function of a name-resolution module whose answer says who gave it (a `provenance` field). It is read from the
 * module the registry holds for the code, so a names code added later is covered without a change here.
 */
function answersWithProvenance (registry: Pick<StandardRegistryView, 'lookup'>, code: string, fn: string): boolean {
  const module = registry.lookup(code)
  const spec = module?.kind === 'name-resolution' && Object.hasOwn(module.functions, fn) ? module.functions[fn] : undefined
  const result = spec?.result
  return result !== undefined && !isStreamResult(result) && result.kind === 'object' && Object.hasOwn(result.fields, 'provenance')
}

/**
 * A row that serves one namespace or record type answers only for it, whatever else its provider serves. What the provider says it
 * answers in each group of a code (`CodeProvider.groups`: a node declared for a profile) goes with it, or the router would hand the
 * node every function of the module, a broadcast included.
 */
function restrictedTo (entry: IntegrationEntry, provider: CodeProvider, registry: Pick<StandardRegistryView, 'lookup'>): CodeProvider {
  if (entry.type !== 'name-resolution' && entry.type !== 'data-gathering') return provider
  const names = entry.type === 'name-resolution' && !entry.builtIn
  return {
    id: provider.id,
    name: provider.name,
    where: provider.where,
    codes: provider.codes,
    keys: [entry.key],
    ...(provider.groups === undefined ? {} : { groups: provider.groups }),
    ...(provider.servesTunnel === undefined ? {} : { servesTunnel: provider.servesTunnel }),
    call: async (code, fn, args, context) => {
      const result = await provider.call(code, fn, args, context)
      return names && answersWithProvenance(registry, code, fn) ? sourcedBy(entry, result) : result
    }
  }
}

/**
 * The provider that holds the place of a row the person has not turned off but that cannot answer now, in the list of a code one provider answers alone. It
 * answers every call `unavailable` and is never asked for anything: the row's own provider, when there is one, is only read for its name. The router ends the
 * call at the first provider of the key, so a call stops here and never reaches a row below. Its id is its own, so a miss never strikes the row.
 */
function standInFor (entry: IntegrationEntry, code: string, known: CodeProvider | undefined): CodeProvider {
  return {
    id: `${entry.id}#stand-in`,
    name: known?.name ?? entry.name,
    where: known?.where ?? (entry.origin === undefined ? 'this computer' : new URL(entry.origin).host),
    codes: [code],
    ...(entry.type === 'name-resolution' || entry.type === 'data-gathering' ? { keys: [entry.key] } : {}),
    // It holds every call, a call in a tunnel's profile included, by refusing it: skipped there, the walk would go on to the row below.
    servesTunnel: true,
    call: async (_code, fn) => {
      if (answersAlone(code, fn)) noteRefusedCall(code, fn, 'first-cannot-answer')
      throw fail('unavailable', 'The first resolver of the name cannot answer.')
    }
  }
}

/** A provider in the list of a code, with the row it stands for; a stand-in is the place of a row that cannot answer. */
interface Placed {
  readonly entry: IntegrationEntry
  readonly provider: CodeProvider
  readonly standIn: boolean
}

export function createRegistryProviders ({ integrations, held, coreFor, hosted, shared, skip, scoped, registry = liveRegistry().view, changes = liveRegistry() }: RegistryProvidersOptions): RegistryProviders {
  const bound = new Map<string, string>()
  const hostedKept = new Map<string, { readonly hash: string | undefined, readonly provider: CodeProvider | undefined }>()
  // A provider made before the standard it provides is defined answers no group of it.
  changes.onChange(() => { hostedKept.clear() })

  /** The provider of a hosted row, made once for the declaration the person accepted and the standards held: an update the person accepted, or a standard installed or removed, makes a new one. */
  function hostedFor (entry: IntegrationEntry): CodeProvider | undefined {
    // A built-in that runs a bundle of the browser's own (`NewBuiltIn.hosted`) has a principal and a declaration, and is a hosted row like an installed one.
    if (hosted === undefined || entry.principal === undefined) return undefined
    const kept = hostedKept.get(entry.principal)
    if (kept !== undefined && kept.hash === entry.declarationHash) return kept.provider
    const provider = hosted(entry)
    hostedKept.set(entry.principal, { hash: entry.declarationHash, provider })
    return provider
  }

  /**
   * The rows that are on, that stand for a provider and provide the module code, in the person's order. Ask rows answer no call:
   * asking belongs to loading. A row Orivon turned off answers none, whatever state it is read in. The one call an Ask row does answer is the
   * browser's own load through it, once the person said yes for that load (`LOAD_CODE`, made as the verifier).
   */
  function rowsFor (code: string, states: readonly IntegrationEntry['state'][] = ['on']): IntegrationEntry[] {
    return integrations.entries()
      .filter((entry) => states.includes(entry.state) && (bound.has(entry.id) || hostedFor(entry) !== undefined || sharedFor(entry) !== undefined) && integrations.revocationOf(entry) === undefined &&
        (sharedFor(entry) === undefined || moduleOf(entry.key) === code) && entryProvides(entry).some((provided) => moduleOf(provided) === code))
      .sort((a, b) => a.order - b.order)
  }

  /**
   * For a code one provider answers alone: the rows of an ordered group that provide it and that the person has not turned off, in the person's order, whatever
   * state they are in. A row that is revoked, passed over, asking, stopped or without a provider is not left out here, as `rowsFor` leaves it: it holds its place.
   * A revocation leaves its row off in the registry, so a revoked row is kept for the reason it names and not for its state.
   */
  function placedRows (code: string): IntegrationEntry[] {
    return integrations.entries()
      .filter((entry) => (entry.state !== 'off' || integrations.revocationOf(entry) !== undefined) && GROUP_BY_TYPE[entry.type] === 'ordered' && (sharedFor(entry) === undefined || moduleOf(entry.key) === code) &&
        entryProvides(entry).some((provided) => moduleOf(provided) === code))
      .sort((a, b) => a.order - b.order)
  }

  const sharedFor = (entry: IntegrationEntry): string | undefined => entry.builtIn ? undefined : shared?.(entry)

  /** The ids of the providers a row stands for: those bound to a row and those a row answers through (`shared`), whatever state the row is in. No row's provider is also asked as one no row governs. */
  function governedIds (): ReadonlySet<string> {
    const ids = new Set(bound.values())
    for (const entry of integrations.entries()) {
      const through = sharedFor(entry)
      if (through !== undefined) ids.add(through)
    }
    return ids
  }

  const isSkipped = (entry: IntegrationEntry): boolean => entry.principal !== undefined && skip?.(entry.principal) === true

  /** The built-in the browser ships for a key whose active row is skipped: the person's choice to go back to, if they have not turned it off. */
  function builtInBeside (entry: IntegrationEntry, code: string): IntegrationEntry | undefined {
    return integrations.entries().find((row) =>
      row.builtIn && row.state !== 'off' && row.type === entry.type && row.key === entry.key && bound.has(row.id) && integrations.revocationOf(row) === undefined &&
      entryProvides(row).some((provided) => moduleOf(provided) === code))
  }

  /**
   * Whether the browser has a provider for the module code (and the key, for a code that is keyed): a provider no row governs, the
   * core's, or a row that is on and not turned off by Orivon. A row passed over because it keeps failing still counts, so a provider
   * driven to failing never hands its key to a site's own copy.
   */
  function answeredBrowserWide (code: string, key: string | undefined): boolean {
    const serves = (keys: readonly string[] | undefined): boolean => key === undefined || keys === undefined || keys.some((served) => served.toLowerCase() === key.toLowerCase())
    const governed = governedIds()
    if (held(code).some((provider) => !governed.has(provider.id) && serves(provider.keys)) || coreFor(code).length > 0) return true
    return integrations.entries().some((entry) =>
      entry.state === 'on' && integrations.revocationOf(entry) === undefined && entryProvides(entry).some((provided) => moduleOf(provided) === code) &&
      serves(entry.type === 'name-resolution' || entry.type === 'data-gathering' ? [entry.key] : undefined))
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
      const alone = hasAloneFunction(code)
      const rows = alone ? placedRows(code) : rowsFor(code, code === LOAD_CODE && caller === 'internal:verifier' ? ['on', 'ask'] : ['on'])
      // A row passed over for failing is one the rows below it are told of; the rows of a keyed code serve different keys, so it says nothing of theirs.
      const keyed = registry.lookup(code)?.keyedBy !== undefined
      let aside = false
      const below = (provider: CodeProvider): CodeProvider => aside ? { ...provider, belowSetAside: true } : provider
      const answering = rows.flatMap((listed): Placed[] => {
        const providerOf = (row: IntegrationEntry): CodeProvider | undefined => hostedFor(row) ?? available.find((candidate) => candidate.id === (bound.get(row.id) ?? sharedFor(row)))
        // A row one provider answers alone for stays on the list when it cannot answer: the call ends at it, and no row below it decides in its place.
        const holdsPlace = (): Placed[] => alone ? [{ entry: listed, provider: standInFor(listed, code, providerOf(listed)), standIn: true }] : []
        if (alone && (listed.state !== 'on' || integrations.revocationOf(listed) !== undefined)) return holdsPlace()
        let entry: IntegrationEntry | undefined = listed
        if (isSkipped(listed)) {
          entry = GROUP_BY_TYPE[listed.type] === 'exclusive' ? builtInBeside(listed, code) : undefined
          if (entry === undefined && !alone && !keyed) aside = true
        }
        if (entry === undefined) return holdsPlace()
        const hostedProvider = hostedFor(entry)
        // A declaration with several rows answers once for each key it serves, not once for each row.
        if (hostedProvider !== undefined) {
          const once = `${hostedProvider.id}\n${entry.type === 'name-resolution' || entry.type === 'data-gathering' ? entry.key : ''}`
          if (taken.has(once)) return []
          taken.add(once)
        }
        const provider = hostedProvider ?? available.find((candidate) => candidate.id === (bound.get(entry.id) ?? sharedFor(entry)))
        return provider === undefined ? holdsPlace() : [{ entry, provider: below(restrictedTo(entry, provider, registry)), standIn: false }]
      })
      // A row an integration named for its own calls answers them alone; one that is off or gone leaves the person's order.
      const chosen = overrideFor(caller, code)
      const own = chosen === undefined ? undefined : answering.find(({ entry, standIn }) => !standIn && entry.id === chosen)
      if (own !== undefined) {
        const { belowSetAside: _, ...alone } = own.provider
        return [alone]
      }
      const governed = governedIds()
      return [...answering.map(({ provider }) => provider), ...available.filter((provider) => !governed.has(provider.id)).map(below), ...(scoped?.(code, caller, (key) => answeredBrowserWide(code, key)) ?? []).map(below)]
    },
    coreFor
  }
}
