// Which network code an integration's level follows, read from its declaration. A node that declares no server (`net` is `[]`) and reads one
// network code reaches nothing but what that code's provider reaches for it, so it is never shown better connected than that provider. A node
// that lists any server, or leaves `net` out, reaches servers of its own and follows nothing. Plain TypeScript: no Electron.
import { moduleCodeOf } from '../../broker/policy/standard-code.js'
import type { Integration } from '../../contracts/index.js'
import { usesOf } from '../../integrations/dependency-graph.js'
import type { StandardRegistryView } from '../../standards/registry.js'
import { answersGroup } from './standard-router.js'
import type { StandardsService } from './standards-service.js'

/** The network code a declaration reads through, as the module it belongs to and the groups the declaration's uses of it cover. */
export interface FollowedCode {
  readonly code: string
  readonly groups: readonly string[]
}

/**
 * The one network code `declaration` uses, when its `net` is `[]` and exactly one module of the codes it uses is a network node's (`nodeKind`); undefined otherwise.
 * Codes of one module count once, whichever profiles of it are used: a declaration that reads `ETH_NET_0_1_READONLY` and `ETH_NET_0_1` reads one network code.
 */
export function followedCodeOf (declaration: Integration, view: Pick<StandardRegistryView, 'lookup' | 'groupsFor'>): FollowedCode | undefined {
  if (!('net' in declaration) || declaration.net === undefined || declaration.net.length > 0) return undefined
  const read = new Map<string, Set<string>>()
  for (const { code } of usesOf(declaration)) {
    const module = moduleCodeOf(code)
    if (module === undefined || view.lookup(code)?.nodeKind === undefined) continue
    const groups = read.get(module) ?? new Set<string>()
    for (const group of view.groupsFor(code)) groups.add(group)
    read.set(module, groups)
  }
  if (read.size !== 1) return undefined
  const [[code, groups]] = [...read] as [[string, Set<string>]]
  return { code, groups: [...groups] }
}

/** The provider that answers `groups` of `code` for the browser's own calls now: the first of the person's order, as the router asks them, and never `except`, the integration that follows it. */
export function firstAnswering (standards: Pick<StandardsService, 'providers'>, { code, groups }: FollowedCode, except?: string): () => string | undefined {
  return () => standards.providers.providersFor(code, 'internal:browser').find((provider) => provider.id !== except && groups.some((group) => answersGroup(provider, code, group)))?.id
}
