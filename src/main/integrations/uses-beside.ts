// The uses of an integration that name a code its own site defines in the same install or update. The plan reads every use against the standards
// the browser holds, so such a code is not described then, and the question would grant nothing of it: a facilitator could never reach the
// node its site ships beside it. Once the site's standards are checked they are read as if held, and each node of the same install that
// answers the code is named as answering it.
import type { Integration } from '../../contracts/index.js'
import { redefinedGroups } from '../../standards/module-diff.js'
import type { StandardModule } from '../../standards/module-format.js'
import { checkStandard, withSiteStandards } from './conformance-at-install.js'
import type { ConformanceDeps } from './conformance-at-install.js'
import type { InstallPlan, PlanItem } from './install-plan.js'
import type { IntegrationBundles } from './integration-bundles.js'
import { plannedUses } from './planned-uses.js'
import type { Answerer, PlannedUse, StandardsRead } from './planned-uses.js'

/** The nodes among `items` that answer `module`, as the question names them. */
function nodesBeside (items: readonly PlanItem[], module: StandardModule): readonly Answerer[] {
  return items.flatMap((item): Answerer[] => item.declaration.type === 'network-node' && item.declaration.codes.includes(module.code) ? [{ id: item.id, name: item.declaration.name, where: 'beside it' }] : [])
}

/**
 * `items` with the uses of the ones that use a code of `modules` read against it, and the standards that read them. Items that use no such
 * code, and the standards when there is no such module, are returned as they were.
 */
export function usesBesideStandards (standards: StandardsRead, items: readonly PlanItem[], modules: ReadonlyMap<string, StandardModule>, origin: string, anew: ReadonlySet<string> = new Set()): { readonly items: readonly PlanItem[], readonly standards: StandardsRead } {
  const site = [...modules.values()].filter((module) => standards.view.lookup(module.code) === null || anew.has(module.code))
  if (site.length === 0) return { items, standards }
  const view = withSiteStandards(standards.view, site, origin)
  const read: StandardsRead = { ...standards, view }
  const defined = new Map(site.map((module) => [module.code, module]))
  const placed = items.map((item): PlanItem => {
    if (!(item.declaration.uses ?? []).some((use) => defined.has(view.lookup(use.code)?.code ?? ''))) return item
    // A use the plan left off is never read again: only the ones the item keeps are offered.
    const kept = new Set(item.uses.map((use) => use.code))
    const uses = plannedUses(item.declaration, read).filter((use) => kept.has(use.code)).map((use): PlannedUse => {
      const module = defined.get(view.lookup(use.code)?.code ?? '')
      return module === undefined ? use : { ...use, answeredBy: nodesBeside(items, module) }
    })
    return { ...item, uses }
  })
  return { items: placed, standards: read }
}

/**
 * `offered` as an update's question reads it: the uses of a code one of its own standards defines anew, or defines for the first time, read
 * against that definition, with the standards that read them and the codes whose held groups now mean something else. A definition that
 * cannot be fetched or fails its checks is left out; the update's checks refuse it.
 */
export async function offeredBesideStandards (
  deps: { readonly standards: StandardsRead, readonly bundles: Pick<IntegrationBundles, 'stage' | 'readFetched'>, readonly decoders?: ConformanceDeps['decoders'] },
  installed: readonly { readonly declaration: Integration }[],
  offered: InstallPlan,
  signal?: AbortSignal
): Promise<{ readonly plan: InstallPlan, readonly standards: StandardsRead, readonly redefined: ReadonlySet<string> }> {
  const used = new Set(offered.items.flatMap((item) => (item.declaration.uses ?? []).map((use) => use.code)))
  // A definition is read when a use waits on it, or when it is another file than the one accepted.
  const fresh = offered.items.flatMap((item) => {
    const next = item.declaration
    if (next.type !== 'standard') return []
    const known = deps.standards.view.lookup(next.code) !== null
    const moved = installed.some(({ declaration }) => declaration.type === 'standard' && declaration.code === next.code && declaration.hash !== next.hash)
    return (known ? moved : used.has(next.code)) ? [next] : []
  })
  const redefined = new Set<string>()
  const unread = { plan: offered, standards: deps.standards, redefined }
  if (fresh.length === 0) return unread
  const staged = await deps.bundles.stage(offered.read, offered.origin, signal)
  if (!staged.ok) return unread
  const modules = new Map<string, StandardModule>()
  try {
    for (const declaration of fresh) {
      const checked = await checkStandard(declaration, {
        files: { origin: offered.origin, read: async (path, maxBytes) => await deps.bundles.readFetched(staged, path, maxBytes) },
        registry: deps.standards.view,
        decoders: deps.decoders,
        invokeFor: undefined
      })
      if (!checked.ok) continue
      const before = deps.standards.view.lookup(checked.module.code)
      if (before !== null && redefinedGroups(before, checked.module).length === 0) continue
      if (before !== null) redefined.add(checked.module.code)
      modules.set(checked.module.code, checked.module)
    }
  } finally {
    await staged.discard()
  }
  const beside = usesBesideStandards(deps.standards, offered.items, modules, offered.origin, redefined)
  return { plan: { ...offered, items: beside.items }, standards: beside.standards, redefined }
}
