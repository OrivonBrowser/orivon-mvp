// Which functions of a code are reads, for what a door may name. A read a door names in its data (`quiet` of a `PageDoor`) is made by the browser itself for a page nobody connected, so it is
// held to one that takes nothing and answers a whole number, of the nodes of a chain Orivon defines: it can carry nothing out and says nothing of the person.
import type { Integration, QuietRead, StandardCode } from '../../contracts/index.js'
import { nodeKindOf } from '../../standards/module-format.js'
import type { FunctionSpec, StandardModule } from '../../standards/module-format.js'
import type { StandardRegistryView } from '../../standards/registry.js'
import { doorRead } from './install-refusals.js'
import type { Refusal } from './install-refusals.js'
import { isOfficialModule } from './reach-tables.js'

type View = Pick<StandardRegistryView, 'lookup' | 'groupsFor' | 'isBrowserOnly'>

/** `fn` of the module of `code`, when it is of a group that reads or gives a site addresses, and of no Account's doing. */
function readOf (code: StandardCode, fn: string, view: View): { readonly module: StandardModule, readonly spec: FunctionSpec } | undefined {
  const module = view.lookup(code)
  const spec = module !== null && Object.hasOwn(module.functions, fn) ? module.functions[fn] : undefined
  if (module === null || spec === undefined || !view.groupsFor(code).includes(spec.group)) return undefined
  const section = module.groups[spec.group]?.section
  return spec.effect !== 'account' && (section === 'read' || section === 'addresses') ? { module, spec } : undefined
}

export const isRead = (code: StandardCode, fn: string, view: View): boolean => readOf(code, fn, view) !== undefined

/** Whether a door may name the read: see the head of this file. */
export function isQuietRead (read: QuietRead, view: View): boolean {
  const found = readOf(read.code, read.fn, view)
  if (found === undefined) return false
  const { module, spec } = found
  return isOfficialModule(module) && module.kind === 'network-node' && nodeKindOf(module) === 'chain' && !view.isBrowserOnly(read.code, spec.group) && spec.args.length === 0 && spec.result.kind === 'integer'
}

export function doorReadRefusals (declaration: Integration, view: View): readonly Refusal[] {
  if (declaration.type !== 'crypto') return []
  const reads = (declaration.page ?? []).flatMap((door) => Object.values(door.quiet?.answers ?? {}).flatMap((answer) => 'read' in answer ? [answer.read] : []))
  return reads.filter((read) => !isQuietRead(read, view)).slice(0, 1).map((read) => doorRead(read.code, read.fn))
}
