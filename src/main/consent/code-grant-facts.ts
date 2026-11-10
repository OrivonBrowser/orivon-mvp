// What the question for a code says that only the running browser knows: the module's title and icon, what each group
// teaches the answering side, what a group can send out of the page it is given to, and which provider would answer it now.
// Read from the standards at each ask, so a provider the person added a moment ago is the one named. The page never sees
// any of it: it is drawn to the person, and the answer the page gets is the same whatever this says.
import { CHANNEL_WORDS, SITE_CHANNEL_GROUPS } from '../integrations/reach-tables.js'
import { answersGroup } from '../standards/standard-router.js'
import type { StandardsService } from '../standards/standards-service.js'
import type { CodeFacts, CodeIcon, FactsOf, ProviderLine } from './code-grant-words.js'

/** The modules that reach a store of files rather than a chain or a score; their kind is the same as a chain's. */
const STORAGE_MODULES: ReadonlySet<string> = new Set(['IPFS_0_1', 'IPFS_0_2', 'SWARM_0_1', 'SWARM_0_2', 'ETHFS_0_1'])

const iconOf = (kind: string, moduleCode: string): CodeIcon => {
  if (kind === 'web3-score') return 'code-score'
  return STORAGE_MODULES.has(moduleCode) ? 'code-storage' : 'code-network'
}

/** The facts of a code a page may use, or undefined for one no module defines. */
export function codeFactsOf (standards: Pick<StandardsService, 'view' | 'providers' | 'connectionLevels'>): FactsOf {
  return (code) => {
    const described = standards.view.describe(code)
    const module = standards.view.lookup(code)
    if (described === null || module === null) return undefined
    const learns: Record<string, string | undefined> = {}
    const sends: Record<string, string | undefined> = {}
    const answeredBy: Record<string, ProviderLine | undefined> = {}
    const meters: Record<string, string | undefined> = {}
    for (const group of described.groups) {
      learns[group.id] = group.learns
      const channel = `${module.code}.${group.id}`
      sends[group.id] = SITE_CHANNEL_GROUPS.has(channel) ? CHANNEL_WORDS[channel] : undefined
      meters[group.id] = standards.view.meterOf(code, group.id)?.unit
      // A group the browser answers itself is never answered by an added provider, as the router decides it.
      const table = group.coreAnswered ? standards.providers.coreFor(described.definedBy) : standards.providers.providersFor(described.definedBy)
      const first = table.find((provider) => answersGroup(provider, described.definedBy, group.id))
      if (first !== undefined) answeredBy[group.id] = { name: first.name, where: first.where, connection: standards.connectionLevels.levelOf(first.id) }
    }
    const facts: CodeFacts = { title: described.title, icon: iconOf(module.kind, module.code), learns, sends, answeredBy, meters }
    return facts
  }
}

/** How long a question waits for the score providers to rate a connection before it is drawn as it stands. */
const CONNECTION_WAIT_MS = 1500

/** Asks the score providers about the first provider of each group of the codes, a question that waits for it draws a settled level, and `code-grant-prompt.ts` does not wait, so its next question draws it. A curated provider asks no one; never rejects. */
export function connectionsRefresherOf (standards: Pick<StandardsService, 'view' | 'providers' | 'connectionLevels'>): (codes: readonly string[]) => Promise<void> {
  return async (codes) => {
    const ids = new Set<string>()
    for (const code of codes) {
      const described = standards.view.describe(code)
      if (described === null) continue
      for (const group of described.groups) {
        const table = group.coreAnswered ? standards.providers.coreFor(described.definedBy) : standards.providers.providersFor(described.definedBy)
        const first = table.find((provider) => answersGroup(provider, described.definedBy, group.id))
        if (first !== undefined) ids.add(first.id)
      }
    }
    await Promise.all([...ids].map(async (id) => await standards.connectionLevels.refresh(id, CONNECTION_WAIT_MS)))
  }
}
