// What the question for a code says that only the running browser knows: the module's title and icon, what each group
// teaches the answering side, what a group can send out of the page it is given to, and which provider would answer it now: the
// first of the person's order that is not switched off, since a switched-off one answers every call `unavailable` and the call goes on.
// Read from the standards at each ask, so a provider the person added a moment ago is the one named. The page never sees
// any of it: it is drawn to the person, and the answer the page gets is the same whatever this says.
import { CHANNEL_WORDS, SITE_CHANNEL_GROUPS } from '../integrations/reach-tables.js'
import { parsePrincipal } from '../../broker/policy/principal.js'
import type { Principal } from '../../broker/policy/principal.js'
import type { BudgetHolding } from '../../broker/use-contracts.js'
import { answersAlone } from '../standards/call-rules.js'
import { answersGroup } from '../standards/standard-router.js'
import type { CodeProvider } from '../standards/standard-router.js'
import type { StandardsService } from '../standards/standards-service.js'
import type { AnswererLine, CodeFacts, CodeIcon, FactsOf, ProviderLine, ThroughFact } from './code-grant-words.js'

/** The modules that reach a store of files rather than a chain or a score; their kind is the same as a chain's. */
const STORAGE_MODULES: ReadonlySet<string> = new Set(['IPFS_0_1', 'IPFS_0_2', 'IPFS_0_3', 'SWARM_0_1', 'SWARM_0_2', 'SWARM_0_3', 'ETHFS_0_1'])

/** Whether `moduleCode` reaches a store of files: what a site's write through it leaves behind is kept for the site, and Delete has to find it. */
export const isStorageModule = (moduleCode: string): boolean => STORAGE_MODULES.has(moduleCode)

const iconOf = (kind: string, moduleCode: string): CodeIcon => {
  if (kind === 'web3-score') return 'code-score'
  return STORAGE_MODULES.has(moduleCode) ? 'code-storage' : 'code-network'
}

/** The icon of the rows of a code: the module's, or the network's for a code no module describes. */
export function codeIconOf (view: Pick<StandardsService['view'], 'lookup'>, code: string): CodeIcon {
  const module = view.lookup(code)
  return module === null ? 'code-network' : iconOf(module.kind, module.code)
}

/** The metered groups an integration holds, by its principal (`broker.use.budgets.holdings`): what it may spend for the sites that call it. */
export type SpendsOf = (integration: string) => readonly Pick<BudgetHolding, 'code' | 'group' | 'unit' | 'budget'>[]

/**
 * The first metered group `provider` spends for a site that calls it, when it is an installed integration and holds one; nothing otherwise, and
 * nothing when its grants cannot be read, so the question is the plain one. Named by the name the integration is installed under, never its principal.
 */
function spentThrough (provider: { readonly id: string, readonly name: string }, spendsOf: SpendsOf | undefined): ThroughFact | undefined {
  if (spendsOf === undefined || parsePrincipal(provider.id)?.kind !== 'integration') return undefined
  try {
    const [first] = spendsOf(provider.id)
    return first === undefined ? undefined : { code: first.code, group: first.group, unit: first.unit, holderBudget: first.budget, name: provider.name }
  } catch (error) {
    console.error('[consent] the metered groups of an integration could not be read for a question:', error)
    return undefined
  }
}

/**
 * The provider of `table` that answers `group` of `moduleCode` now: the first in the table's order that is not switched off. When every one that answers it is
 * switched off, the first of them, so the question still says who the person would turn on.
 */
function answererOf (table: readonly CodeProvider[], moduleCode: string, group: string): CodeProvider | undefined {
  const answering = table.filter((provider) => answersGroup(provider, moduleCode, group))
  return answering.find((provider) => provider.switchedOff?.() !== true) ?? answering[0]
}

/** Whether the router picks the provider of a call by the ending of the name asked, so that more than the first provider may answer. */
const keyedByNamespace = (module: { readonly keyedBy?: { readonly kind: string } }): boolean => module.keyedBy?.kind === 'namespace'

/**
 * The providers of `table` that answer `group` of `moduleCode`, each once however many rows it answers by, with every ending those rows serve, in the
 * order the router asks them. A provider that declares no endings answers every ending, and stays so when another row of it names some.
 */
function namespaceProviders (table: readonly CodeProvider[], moduleCode: string, group: string): readonly { readonly provider: CodeProvider, readonly endings: readonly string[] | undefined }[] {
  const found = new Map<string, { provider: CodeProvider, endings: string[] | undefined }>()
  for (const provider of table) {
    if (!provider.codes.includes(moduleCode) || !answersGroup(provider, moduleCode, group)) continue
    const held = found.get(provider.id)
    if (held === undefined) found.set(provider.id, { provider, endings: provider.keys === undefined ? undefined : [...new Set(provider.keys)] })
    else if (held.endings !== undefined) held.endings = provider.keys === undefined ? undefined : [...new Set([...held.endings, ...provider.keys])]
  }
  return [...found.values()]
}

function namespaceAnswerers (table: readonly CodeProvider[], moduleCode: string, group: string, levelOf: (id: string) => ProviderLine['connection']): readonly AnswererLine[] {
  return namespaceProviders(table, moduleCode, group).map(({ provider, endings }) => ({ name: provider.name, where: provider.where, connection: levelOf(provider.id), endings }))
}

/**
 * The provider the question lists first among those that serve `ending` (a last label with its dot, such as `.eth`) for `group` of a code keyed by namespace, or undefined when
 * none does or the code is not keyed by namespace. It reads the list the question draws, so the two agree; a provider that serves several endings is listed once, at its
 * first row.
 */
export function firstAnswererOf (standards: Pick<StandardsService, 'view' | 'providers'>, code: string, group: string, ending: string): Pick<CodeProvider, 'id' | 'name'> | undefined {
  const described = standards.view.describe(code)
  const module = standards.view.lookup(code)
  const found = described?.groups.find((candidate) => candidate.id === group)
  if (described === null || module === null || found === undefined || !keyedByNamespace(module)) return undefined
  const table = found.coreAnswered ? standards.providers.coreFor(described.definedBy) : standards.providers.providersFor(described.definedBy)
  const wanted = ending.toLowerCase()
  const first = namespaceProviders(table, described.definedBy, group).find(({ endings }) => endings === undefined || endings.some((served) => served.toLowerCase() === wanted))
  return first === undefined ? undefined : { id: first.provider.id, name: first.provider.name }
}

/**
 * The facts of a code a page may use, or undefined for one no module defines. `spendsOf` finds what an integration that answers a group spends. `caller` is the site the facts are read
 * for: the providers the router gives that caller alone, such as the integration the site runs for itself, answer then as they do for its calls.
 */
export function codeFactsOf (standards: Pick<StandardsService, 'view' | 'providers' | 'connectionLevels'>, spendsOf?: SpendsOf, caller?: Principal): FactsOf {
  return (code) => {
    const described = standards.view.describe(code)
    const module = standards.view.lookup(code)
    if (described === null || module === null) return undefined
    const learns: Record<string, string | undefined> = {}
    const sends: Record<string, string | undefined> = {}
    const answeredBy: Record<string, ProviderLine | undefined> = {}
    const answerers: Record<string, readonly AnswererLine[] | undefined> = {}
    const firstAnswers: Record<string, true | undefined> = {}
    const meters: Record<string, string | undefined> = {}
    const through: Record<string, ThroughFact | undefined> = {}
    const spentBy = new Map<string, ThroughFact | undefined>()
    for (const group of described.groups) {
      learns[group.id] = group.learns
      if (standards.view.functionsFor(code, [group.id]).some((fn) => answersAlone(module.code, fn))) firstAnswers[group.id] = true
      const channel = `${module.code}.${group.id}`
      sends[group.id] = SITE_CHANNEL_GROUPS.has(channel) ? CHANNEL_WORDS[channel] : undefined
      meters[group.id] = standards.view.meterOf(code, group.id)?.unit
      // A group the browser answers itself is never answered by an added provider, as the router decides it.
      const table = group.coreAnswered ? standards.providers.coreFor(described.definedBy) : standards.providers.providersFor(described.definedBy, caller)
      const first = answererOf(table, described.definedBy, group.id)
      if (first === undefined) continue
      answeredBy[group.id] = { name: first.name, where: first.where, connection: standards.connectionLevels.levelOf(first.id) }
      if (keyedByNamespace(module)) answerers[group.id] = namespaceAnswerers(table, described.definedBy, group.id, (id) => standards.connectionLevels.levelOf(id))
      // A group with a meter of its own has that box; the box for the other asks what the site may spend through the integration that answers it.
      if (meters[group.id] === undefined) {
        if (!spentBy.has(first.id)) spentBy.set(first.id, spentThrough(first, spendsOf))
        const spent = spentBy.get(first.id)
        if (spent !== undefined) through[group.id] = spent
      }
    }
    const facts: CodeFacts = { title: described.title, icon: iconOf(module.kind, module.code), learns, sends, answeredBy, ...(keyedByNamespace(module) ? { answerers, firstAnswers } : {}), meters, through }
    return facts
  }
}

/** How long a question waits for the score providers to rate a connection before it is drawn as it stands. */
const CONNECTION_WAIT_MS = 1500

/** Asks the score providers about the first provider of each group of the codes (every answerer of a code keyed by namespace), a question that waits for it draws a settled level, and `code-grant-prompt.ts` does not wait, so its next question draws it. A curated provider asks no one; never rejects. */
export function connectionsRefresherOf (standards: Pick<StandardsService, 'view' | 'providers' | 'connectionLevels'>): (codes: readonly string[]) => Promise<void> {
  return async (codes) => {
    const ids = new Set<string>()
    for (const code of codes) {
      const described = standards.view.describe(code)
      const module = standards.view.lookup(code)
      if (described === null || module === null) continue
      for (const group of described.groups) {
        const table = group.coreAnswered ? standards.providers.coreFor(described.definedBy) : standards.providers.providersFor(described.definedBy)
        const first = answererOf(table, described.definedBy, group.id)
        if (first !== undefined) ids.add(first.id)
        if (keyedByNamespace(module)) for (const provider of table) if (provider.codes.includes(described.definedBy) && answersGroup(provider, described.definedBy, group.id)) ids.add(provider.id)
      }
    }
    await Promise.all([...ids].map(async (id) => await standards.connectionLevels.refresh(id, CONNECTION_WAIT_MS)))
  }
}
