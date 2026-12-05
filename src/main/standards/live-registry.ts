// The registry of Standard boundary modules this process uses. It starts with
// the official modules, checked against their pinned hashes, and the
// installer of an integration adds and removes the modules that come with it.
// The broker holds only `view`.

import { createHash } from 'node:crypto'
import { mayDefine, type CodeInstaller } from '../../broker/policy/standard-code.js'
import { canonicalJson } from '../../standards/canonical-json.js'
import type { StandardModule } from '../../standards/module-format.js'
import { redefinedGroups } from '../../standards/module-diff.js'
import { OFFICIAL_MODULE_SHA256, OFFICIAL_MODULES } from '../../standards/official/index.js'
import { createStandardRegistry, type StandardRegistry, type StandardRegistryView } from '../../standards/registry.js'
import type { ModuleValidation } from '../../standards/validate-module.js'

/** An installed module: the groups of an earlier definition of the same code that it changed are `redefined`, and the grants held on them no longer mean what they did. */
export type LiveInstall = Extract<ModuleValidation, { readonly ok: true }> & { readonly redefined: readonly string[] } | Extract<ModuleValidation, { readonly ok: false }>

export interface InstallOptions {
  /** The person was asked about the changed definition and accepted it. Without it a code that is held with another definition is refused. */
  readonly replace?: true
}

export interface LiveRegistry {
  /** The read side, which is all the broker and the router are given. */
  readonly view: StandardRegistryView
  /**
   * Adds the module an installer brings, after checking it may define the code; an official code is never replaced. A code
   * the registry already holds with another definition is refused unless `replace` says the person accepted the change:
   * one code names one version, so a definition that moved needs a new MINOR or MAJOR code. On a replacement the result
   * names the groups whose meaning changed, and the caller takes every grant on them away.
   */
  install (module: StandardModule, installer: CodeInstaller, options?: InstallOptions): LiveInstall
  /** Removes the module defining exactly `code`; false for an official code, one the installer may not define, or one that is not held. */
  uninstall (code: string, installer: CodeInstaller): boolean
  /** Called after each install or removal that changed what the registry holds, so what was judged under the old definitions can be judged again. Returns the removal. */
  onChange (listener: () => void): () => void
  /**
   * Held by an installer for as long as it may still take its change back: `whenFree` waits until every hold has ended, so what a change means for the integrations already installed is
   * judged for good once the change is final, never in between, where a change taken back would leave them with what the judging took. Returns the end of the hold, which may be called twice.
   * A pass that waited and throws is logged, and the ones after it still run.
   */
  hold (): () => void
  /** Runs `run` at once when nothing holds the registry, and otherwise as the last hold ends. */
  whenFree (run: () => void): void
}

/** The codes of `modules` whose canonical JSON does not hash to its pinned value (or has none). */
export function unpinnedModules (modules: readonly StandardModule[], pins: Readonly<Record<string, string>>): readonly string[] {
  return modules
    .filter((module) => pins[module.code] !== moduleHash(module))
    .map((module) => module.code)
}

/** SHA-256 of a module's canonical JSON, lower-case hexadecimal. */
export function moduleHash (module: StandardModule): string {
  return createHash('sha256').update(canonicalJson(module)).digest('hex')
}

/** A registry seeded with `official`; throws when one of them does not match its pin or does not validate. */
export function createLiveRegistry (
  official: readonly StandardModule[] = OFFICIAL_MODULES,
  pins: Readonly<Record<string, string>> = OFFICIAL_MODULE_SHA256
): LiveRegistry {
  const changed = unpinnedModules(official, pins)
  if (changed.length > 0) throw new Error(`official modules differ from their pinned hashes: ${changed.join(', ')}`)
  const officialCodes = new Set(official.map((module) => module.code))
  const registry: StandardRegistry = createStandardRegistry(official)
  const listeners = new Set<() => void>()
  const announce = (): void => { for (const listener of [...listeners]) listener() }
  let holds = 0
  const free: Array<() => void> = []
  return {
    view: registry.asView(),
    onChange (listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    hold () {
      holds += 1
      let ended = false
      return () => {
        if (ended) return
        ended = true
        holds -= 1
        // Each pass is on its own: all of them left the list when the hold ended, so one that throws would drop the passes after it for good, and throw out of the end of a hold, which an installer calls from a `finally`.
        if (holds === 0) {
          for (const run of free.splice(0)) {
            try {
              run()
            } catch (error) {
              console.warn(`[standards] a pass that waited for the registry to be free failed: ${String(error)}`)
            }
          }
        }
      }
    },
    whenFree (run) {
      if (holds === 0) run()
      else free.push(run)
    },
    install (module, installer, options = {}) {
      // Checks and store read the same copy: a getter on the caller's object could answer differently each time.
      let copy: StandardModule
      try {
        copy = structuredClone(module)
      } catch {
        return { ok: false, errors: ['module: not plain data'] }
      }
      const code = typeof copy === 'object' && copy !== null ? (copy as { code?: unknown }).code : undefined
      if (typeof code !== 'string') return withNoRedefinition(registry.install(copy))
      if (officialCodes.has(code)) return { ok: false, errors: [`code: ${code} is an official code and cannot be replaced`] }
      if (!mayDefine(code, installer)) return { ok: false, errors: [`code: ${code} may not be defined by this installer`] }
      const held = registry.list().find((candidate) => candidate.code === code)
      if (held !== undefined && options.replace !== true && moduleHash(held) !== moduleHash(copy)) {
        return { ok: false, errors: [`code: ${code} is defined already, and a changed definition needs a new MINOR or MAJOR code`] }
      }
      const installed = registry.install(copy)
      if (installed.ok) announce()
      return installed.ok ? { ...installed, redefined: held === undefined ? [] : redefinedGroups(held, installed.module) } : installed
    },
    uninstall (code, installer) {
      const removed = !officialCodes.has(code) && mayDefine(code, installer) && registry.uninstall(code)
      if (removed) announce()
      return removed
    }
  }
}

const withNoRedefinition = (result: ModuleValidation): LiveInstall => result.ok ? { ...result, redefined: [] } : result

let shared: LiveRegistry | undefined

/** The one registry of this process, made on first use. */
export function liveRegistry (): LiveRegistry {
  shared ??= createLiveRegistry()
  return shared
}
