// The uses of an integration that name a code its own site defines in the same install. The plan reads every use against the standards
// the browser holds, so such a code is not described then, and the question would grant nothing of it: a facilitator could never reach the
// node its site ships beside it. Once the site's standards are checked they are read as if held, and each node of the same install that
// answers the code is named as answering it.
import type { StandardModule } from '../../standards/module-format.js'
import { withSiteStandards } from './conformance-at-install.js'
import type { PlanItem } from './install-plan.js'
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
export function usesBesideStandards (standards: StandardsRead, items: readonly PlanItem[], modules: ReadonlyMap<string, StandardModule>, origin: string): { readonly items: readonly PlanItem[], readonly standards: StandardsRead } {
  const site = [...modules.values()].filter((module) => standards.view.lookup(module.code) === null)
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
