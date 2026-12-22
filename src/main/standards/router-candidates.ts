// What a function of a standard code declares, and the providers that may answer one call of it, in the order to ask them.

import { fail } from '../../broker/errors.js'
import type { Principal } from '../../broker/policy/principal.js'
import { isStreamResult, type FunctionSpec } from '../../standards/module-format.js'
import { namespaceOf } from './call-rules.js'
import { wordsFor } from './router-words.js'
import type { CodeProvider, StandardRouterOptions } from './router-types.js'

/** Whether `provider` answers the functions of `group` of the module `moduleCode`. */
export function answersGroup (provider: CodeProvider, moduleCode: string, group: string): boolean {
  const groups = provider.groups !== undefined && Object.hasOwn(provider.groups, moduleCode) ? provider.groups[moduleCode] : undefined
  return groups === undefined || groups.includes(group)
}

export interface Declared {
  readonly moduleCode: string
  readonly group: string
  readonly keyed: boolean
  /** The deadline the function declares; undefined for a function of an Account that declares none, which the browser sets no time for. */
  readonly deadlineMs: number | undefined
  readonly spec: FunctionSpec
  /** The function streams its result. */
  readonly streams: boolean
}

export function createCandidates ({ registry, providers }: Pick<StandardRouterOptions, 'registry' | 'providers'>) {
  function declared (code: string, fn: string): Declared | null {
    const module = registry.lookup(code)
    if (module === null || !Object.hasOwn(module.functions, fn) || !registry.functionsFor(code).includes(fn)) return null
    const spec = module.functions[fn]
    return spec === undefined ? null : { moduleCode: module.code, group: spec.group, keyed: module.keyedBy !== undefined && spec.args.some((arg) => arg.name === module.keyedBy?.arg), deadlineMs: spec.deadlineMs, spec, streams: isStreamResult(spec.result) }
  }

  /** The providers a call of `group` of `code` walks, in the order to ask them: the core's own for a coreAnswered group, else the person's rows with a test build's stand-ins at their turns. A call and the question whether anything answers it read this one list. */
  function tableFor (code: string, moduleCode: string, group: string, caller: Principal | undefined): readonly CodeProvider[] {
    return registry.isCoreAnswered(code, group) ? providers.coreFor(moduleCode) : providers.walkFor?.(moduleCode, caller) ?? providers.providersFor(moduleCode, caller)
  }

  /** The providers that may answer this call, in the order to ask them. */
  function candidates (caller: Principal, code: string, fn: string, args: readonly unknown[], moduleCode: string, group: string, keyed: boolean, only: string | undefined): readonly CodeProvider[] {
    const walked = tableFor(code, moduleCode, group, caller)
    // A call that names its provider asks that row: a test build's stand-in takes its turn in a walk, never the place of a row that is asked by name (a resolver of several namespaces is named for one the stand-in does not serve).
    const table = only === undefined || registry.isCoreAnswered(code, group) || walked.some((provider) => provider.id === only) ? walked : providers.providersFor(moduleCode, caller)
    let key: string | null = null
    let byNamespace = false
    if (keyed) {
      const routing = registry.keyOf(code, fn, args)
      if (routing === null) throw fail('invalid', wordsFor('invalid'))
      byNamespace = routing.kind === 'namespace'
      key = byNamespace ? namespaceOf(routing.value) : routing.value.toLowerCase()
      if (key === null) throw fail('invalid', wordsFor('invalid'))
    }
    return table.filter((provider) =>
      provider.codes.includes(moduleCode) &&
      answersGroup(provider, moduleCode, group) &&
      (only === undefined || provider.id === only) &&
      // The row of `*` serves every name no group of its own covers: only a call that names it (`only`) is for it, so a call that walks the table never reaches it for a name of another group. A key that is no namespace is never `*`.
      (key === null || provider.keys === undefined || provider.keys.some((served) => served.toLowerCase() === key || (only !== undefined && byNamespace && served === '*')))
    )
  }

  return { declared, tableFor, candidates }
}
