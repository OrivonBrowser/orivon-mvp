// What the browser needs to know of one call of a standard code before anyone is asked about it: the module that defines it, the words of its
// group, the section and effect that set its floor, the shape of its arguments and the decoder that can explain it. Pure; it reads the registry
// and decides nothing beyond the floors it names.

import { agentFloor, type AgentFloor, type Section } from './floors.js'
import type { ArgSpec, DecoderSpec, StandardModule } from './module-format.js'
import { hasOwnSheet } from './own-sheet.js'
import type { StandardRegistryView } from './registry.js'

export interface CallView {
  /** The code of the module that defines the function, with no profile. */
  readonly moduleCode: string
  readonly title: string
  readonly fn: string
  readonly group: string
  /** The plain words the grant prompt shows for the group. */
  readonly groupWords: string
  readonly section: Section
  /** The group's risk, raised to its section's floor. */
  readonly risk: number
  readonly effect: string
  readonly args: readonly ArgSpec[]
  readonly decoder: StandardModule['decoder']
  /** What the core needs when an AI agent makes the call. */
  readonly floor: AgentFloor
}

/** The call `fn` of `code` as a caller of that code can make it: null when the code is unknown, or the function is not one of the groups the code covers. */
export function callViewOf (registry: Pick<StandardRegistryView, 'lookup' | 'describe' | 'functionsFor'>, code: string, fn: string): CallView | null {
  const module = registry.lookup(code)
  if (module === null || !Object.hasOwn(module.functions, fn) || !registry.functionsFor(code).includes(fn)) return null
  const spec = module.functions[fn]
  const view = registry.describe(code)
  const group = spec === undefined ? undefined : view?.groups.find((candidate) => candidate.id === spec.group)
  if (spec === undefined || group === undefined) return null
  return {
    moduleCode: module.code,
    title: module.title,
    fn,
    group: spec.group,
    groupWords: group.words,
    section: group.section,
    risk: group.risk,
    effect: spec.effect,
    args: spec.args,
    decoder: module.decoder as DecoderSpec | undefined,
    floor: agentFloor(group.section, spec.effect, hasOwnSheet(module, spec.group))
  }
}
