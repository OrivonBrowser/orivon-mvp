// The modules the core knows, and the questions the rest of the broker asks
// of them: which module answers a requested code, which groups and functions
// it covers, how risky a group is, whether a call has the declared shape, and
// where the router should look for a provider. A module is validated before
// it is held, so nothing here re-checks what the validator guarantees.

import { satisfiesCode, parseStandardCode } from '../broker/policy/standard-code.js'
import { effectiveRisk, requiresCallConfirmation, type Section } from './floors.js'
import type { FunctionSpec, GroupSpec, KeyKind, MeterSpec, StandardModule } from './module-format.js'
import { checkArgs, checkResult, type ShapeCheck } from './call-shape.js'
import type { TypeSpec } from './type-spec.js'
import { validateModule, type ModuleValidation } from './validate-module.js'

/** What the grant prompt and the integration pages show for one group. */
export interface GroupView {
  readonly id: string
  readonly words: string
  /** The module's risk raised to its section's floor. */
  readonly risk: number
  readonly section: Section
  readonly learns: string
  readonly privacy: string
  readonly browserOnly: boolean
  readonly coreAnswered: boolean
}

export interface CodeView {
  /** The code as requested. */
  readonly code: string
  /** The code of the module that defines it. */
  readonly definedBy: string
  readonly title: string
  readonly waitWords: string
  readonly description: string
  readonly openToIntegrations?: true
  readonly groups: readonly GroupView[]
}

/** What the person is asked before a call of a function of a group marked `confirmEachCall`, in the words of the module that defines it. */
export interface ConfirmedCall {
  /** The code of the module that defines the function. */
  readonly moduleCode: string
  /** The module's title, as the sheet names the standard. */
  readonly title: string
  readonly group: string
  readonly words: string
  readonly learns: string
  readonly privacy: string
  /** The group's risk raised to its section's floor. */
  readonly risk: number
  /** The text of the argument the mark names, when the call gave one; undefined when the function takes none by that name, or the call left it out. */
  readonly address: string | undefined
  /** How the function's result says a refusal, when it does: the words its `verdict` field takes, the fields it has and the words of its `reason`. Absent when the result has no `verdict` choice; a refusal is then an error. */
  readonly refusal?: RefusalForm
  /** Set for a call the floors confirm and no mark does: asked each time, with no answer kept and none given by a mode. */
  readonly floor?: true
}

/** What a function's result lets the browser say of a call it did not let through, so the caller reads a verdict and not an error. */
export interface RefusalForm {
  readonly verdicts: readonly string[]
  readonly fields: readonly string[]
  readonly reasons: readonly string[]
}

export interface RoutingKey {
  readonly kind: KeyKind
  readonly value: string
}

/** The read side of the registry, which is all most of the broker holds. */
export interface StandardRegistryView {
  lookup (code: string): StandardModule | null
  groupsFor (code: string): readonly string[]
  functionsFor (code: string, groups?: readonly string[]): readonly string[]
  checkCall (code: string, fn: string, args: readonly unknown[]): ShapeCheck
  checkResult (code: string, fn: string, value: unknown): ShapeCheck
  riskOf (code: string, group: string): number | null
  needsConfirmation (code: string, fn: string): boolean
  describe (code: string): CodeView | null
  /** Whether the code, or one group of it, is closed to whoever is not the browser; `forIntegration` asks for an integration, which a module that is `openToIntegrations` does not close to. */
  isBrowserOnly (code: string, group?: string, forIntegration?: boolean): boolean
  isCoreAnswered (code: string, group?: string): boolean
  keyOf (code: string, fn: string, args: readonly unknown[]): RoutingKey | null
  /**
   * What the person is asked before a call of `fn` with `args`, when the function is one a group's `confirmEachCall` lists; null for any other function, and for a code nothing defines.
   * The call has been checked against the function's shape: `address` is the argument the mark names, as the call gave it.
   */
  confirmFor (code: string, fn: string, args: readonly unknown[]): ConfirmedCall | null
  /** The meter of a group the module meters; null for any other group, and for a code or group nothing defines. */
  meterOf (code: string, group: string): MeterSpec | null
  /** The meter a call of `fn` is counted by: its group's, unless the function is marked unmetered. */
  meterFor (code: string, fn: string): MeterSpec | null
  list (): readonly StandardModule[]
}

export interface StandardRegistry extends StandardRegistryView {
  /** Holds `module` in place of any module of the same code; refuses one that does not validate. */
  install (module: StandardModule): ModuleValidation
  /** Forgets the module defining exactly `code`; whether there was one. */
  uninstall (code: string): boolean
  /** The read side only, for callers that must not install. */
  asView (): StandardRegistryView
}

/** Whether the browser asks the person before each call of `fn` goes on. The call's time starts at their yes (`oncePermitted`, `call-context.ts`), so no clock runs on the question. */
export function asksFirst (registry: Pick<StandardRegistryView, 'confirmFor' | 'isCoreAnswered'>, code: string, fn: string): boolean {
  const marked = registry.confirmFor(code, fn, [])
  return marked !== null && !registry.isCoreAnswered(code, marked.group)
}

/** A registry holding `modules`, which are already validated; throws on one that is not. */
export function createStandardRegistry (modules: readonly StandardModule[] = []): StandardRegistry {
  const installed = new Map<string, StandardModule>()

  /** The module answering `code` and the groups that code covers, or null. */
  function resolve (code: string): { module: StandardModule, groups: readonly string[] } | null {
    const requested = parseStandardCode(code)
    if (requested === null) return null
    // The nearest MINOR that serves the code, so a newer definition added beside it never changes what a held grant means.
    let best: StandardModule | null = null
    let bestMinor = Number.POSITIVE_INFINITY
    for (const module of installed.values()) {
      if (!satisfiesCode(module.code, code)) continue
      if (requested.profile !== undefined && module.profiles?.[requested.profile] === undefined) continue
      const minor = parseStandardCode(module.code)?.minor ?? 0
      if (minor < bestMinor) { best = module; bestMinor = minor }
    }
    if (best === null) return null
    if (requested.profile === undefined) return { module: best, groups: Object.keys(best.groups) }
    return { module: best, groups: best.profiles?.[requested.profile] ?? [] }
  }

  function functionIn (code: string, name: string): { module: StandardModule, fn: FunctionSpec } | null {
    const found = resolve(code)
    if (found === null || !Object.hasOwn(found.module.functions, name)) return null
    const fn = found.module.functions[name] as FunctionSpec
    return found.groups.includes(fn.group) ? { module: found.module, fn } : null
  }

  function groupFlag (module: StandardModule, group: string | undefined, flag: 'browserOnly' | 'coreAnswered'): boolean {
    if (module[flag] === true) return true
    if (group === undefined || !Object.hasOwn(module.groups, group)) return false
    return (module.groups[group] as GroupSpec)[flag] === true
  }

  const view: StandardRegistryView = {
    lookup: (code) => resolve(code)?.module ?? null,
    groupsFor: (code) => resolve(code)?.groups ?? [],
    functionsFor (code, groups) {
      const found = resolve(code)
      if (found === null) return []
      const wanted = groups === undefined ? found.groups : found.groups.filter((id) => groups.includes(id))
      return Object.entries(found.module.functions).filter(([, fn]) => wanted.includes(fn.group)).map(([name]) => name)
    },
    checkCall (code, fn, args) {
      const found = functionIn(code, fn)
      return found === null ? { ok: false, reason: `${fn} is not a function of ${code}` } : checkArgs(found.fn, args)
    },
    checkResult (code, fn, value) {
      const found = functionIn(code, fn)
      return found === null ? { ok: false, reason: `${fn} is not a function of ${code}` } : checkResult(found.fn, value)
    },
    riskOf (code, group) {
      const found = resolve(code)
      if (found === null || !found.groups.includes(group) || !Object.hasOwn(found.module.groups, group)) return null
      const spec = found.module.groups[group] as GroupSpec
      return effectiveRisk(spec.risk, spec.section)
    },
    needsConfirmation (code, fn) {
      const found = functionIn(code, fn)
      if (found === null) return false
      const section = (found.module.groups[found.fn.group] as GroupSpec).section
      return requiresCallConfirmation(section, found.fn.effect)
    },
    describe (code) {
      const found = resolve(code)
      if (found === null) return null
      const { module } = found
      return {
        code,
        definedBy: module.code,
        title: module.title,
        waitWords: module.waitWords,
        description: module.description,
        ...(module.openToIntegrations === true ? { openToIntegrations: true as const } : {}),
        groups: found.groups.map((id) => {
          const group = module.groups[id] as GroupSpec
          return {
            id,
            words: group.words,
            risk: effectiveRisk(group.risk, group.section),
            section: group.section,
            learns: group.learns,
            privacy: group.privacy,
            browserOnly: groupFlag(module, id, 'browserOnly'),
            coreAnswered: groupFlag(module, id, 'coreAnswered')
          }
        })
      }
    },
    isBrowserOnly (code, group, forIntegration) {
      const found = resolve(code)
      if (found === null || (forIntegration === true && found.module.openToIntegrations === true)) return false
      return groupFlag(found.module, group, 'browserOnly')
    },
    isCoreAnswered (code, group) {
      const found = resolve(code)
      return found !== null && groupFlag(found.module, group, 'coreAnswered')
    },
    keyOf (code, name, args) {
      const found = functionIn(code, name)
      const keyedBy = found?.module.keyedBy
      if (found === null || keyedBy === undefined) return null
      const index = found.fn.args.findIndex((arg) => arg.name === keyedBy.arg)
      const value = index === -1 ? undefined : args[index]
      return typeof value === 'string' ? { kind: keyedBy.kind, value } : null
    },
    confirmFor (code, name, args) {
      const found = functionIn(code, name)
      if (found === null) return null
      const group = found.module.groups[found.fn.group] as GroupSpec
      const mark = group.confirmEachCall
      if (mark === undefined || !mark.functions.includes(name)) return null
      const index = mark.address === undefined ? -1 : found.fn.args.findIndex((arg) => arg.name === mark.address)
      const given = index === -1 ? undefined : args[index]
      const address = typeof given === 'string' ? given : undefined
      return {
        moduleCode: found.module.code,
        title: found.module.title,
        group: found.fn.group,
        words: group.words,
        learns: group.learns,
        privacy: group.privacy,
        risk: effectiveRisk(group.risk, group.section),
        address,
        ...refusalIn(found.fn.result)
      }
    },
    meterOf (code, group) {
      const found = resolve(code)
      if (found === null || !found.groups.includes(group) || !Object.hasOwn(found.module.groups, group)) return null
      return (found.module.groups[group] as GroupSpec).meter ?? null
    },
    meterFor (code, name) {
      const found = functionIn(code, name)
      if (found === null || found.fn.unmetered === true) return null
      return (found.module.groups[found.fn.group] as GroupSpec).meter ?? null
    },
    list: () => [...installed.values()]
  }

  const registry: StandardRegistry = {
    ...view,
    install (module) {
      // Validate the copy that is kept: a getter or a value that is not data cannot differ between the check and the store.
      let copy: StandardModule
      try {
        copy = structuredClone(module)
      } catch {
        return { ok: false, errors: ['module: not plain data'] }
      }
      const result = validateModule(copy)
      if (!result.ok) return result
      installed.set(copy.code, deepFreeze(copy))
      return { ok: true, module: copy }
    },
    uninstall: (code) => installed.delete(code),
    asView: () => view
  }

  for (const module of modules) {
    const result = registry.install(module)
    if (!result.ok) throw new Error(`module ${String(module.code)} is not valid: ${result.errors.join('; ')}`)
  }
  return registry
}

/** The refusal form of a result that is an object with a `verdict` choice, as a member to spread into a `ConfirmedCall`; nothing for any other result. */
export function refusalIn (result: FunctionSpec['result']): { readonly refusal: RefusalForm } | Record<string, never> {
  if (result.kind !== 'object') return {}
  const verdict = result.fields['verdict'] as TypeSpec | undefined
  if (verdict?.kind !== 'enum') return {}
  const reason = result.fields['reason'] as TypeSpec | undefined
  return { refusal: { verdicts: verdict.values, fields: Object.keys(result.fields), reasons: reason?.kind === 'enum' ? reason.values : [] } }
}

/** Freezes `value` and everything inside it, so what the registry hands out cannot be edited. */
function deepFreeze<T> (value: T): T {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value)
    for (const inner of Object.values(value)) deepFreeze(inner)
  }
  return value
}
