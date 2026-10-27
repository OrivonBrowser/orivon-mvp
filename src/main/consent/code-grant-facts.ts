// What the question for a code says that only the running browser knows: the module's title and icon, what each group
// teaches the answering side, and which provider would answer it now. Read from the standards at each ask, so a provider
// the person added a moment ago is the one named. The page never sees any of it: it is drawn to the person, and the answer
// the page gets is the same whatever this says.
import type { StandardsService } from '../standards/standards-service.js'
import type { CodeFacts, CodeIcon, FactsOf, ProviderLine } from './code-grant-words.js'

/** The modules that reach a store of files rather than a chain or a score; their kind is the same as a chain's. */
const STORAGE_MODULES: ReadonlySet<string> = new Set(['IPFS_0_1', 'SWARM_0_1'])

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
    const answeredBy: Record<string, ProviderLine | undefined> = {}
    for (const group of described.groups) {
      learns[group.id] = group.learns
      // A group the browser answers itself is never answered by an added provider, as the router decides it.
      const table = group.coreAnswered ? standards.providers.coreFor(described.definedBy) : standards.providers.providersFor(described.definedBy)
      const first = table[0]
      if (first !== undefined) answeredBy[group.id] = { name: first.name, where: first.where, connection: standards.connectionLevels.levelOf(first.id) }
    }
    const facts: CodeFacts = { title: described.title, icon: iconOf(module.kind, module.code), learns, answeredBy }
    return facts
  }
}
