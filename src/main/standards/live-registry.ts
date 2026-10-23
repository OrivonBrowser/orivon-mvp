// The registry of Standard boundary modules this process uses. It starts with
// the official modules, checked against their pinned hashes, and the
// installer of an integration adds and removes the modules that come with it.
// The broker holds only `view`.

import { createHash } from 'node:crypto'
import { mayDefine, type CodeInstaller } from '../../broker/policy/standard-code.js'
import { canonicalJson } from '../../standards/canonical-json.js'
import type { StandardModule } from '../../standards/module-format.js'
import { OFFICIAL_MODULE_SHA256, OFFICIAL_MODULES } from '../../standards/official/index.js'
import { createStandardRegistry, type StandardRegistry, type StandardRegistryView } from '../../standards/registry.js'
import type { ModuleValidation } from '../../standards/validate-module.js'

export interface LiveRegistry {
  /** The read side, which is all the broker and the router are given. */
  readonly view: StandardRegistryView
  /** Adds the module an installer brings, after checking it may define the code; an official code is never replaced. */
  install (module: StandardModule, installer: CodeInstaller): ModuleValidation
  /** Removes the module defining exactly `code`; false for an official code, one the installer may not define, or one that is not held. */
  uninstall (code: string, installer: CodeInstaller): boolean
}

/** The codes of `modules` whose canonical JSON does not hash to its pinned value (or has none). */
export function unpinnedModules (modules: readonly StandardModule[], pins: Readonly<Record<string, string>>): readonly string[] {
  return modules
    .filter((module) => pins[module.code] !== createHash('sha256').update(canonicalJson(module)).digest('hex'))
    .map((module) => module.code)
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
  return {
    view: registry.asView(),
    install (module, installer) {
      // Checks and store read the same copy: a getter on the caller's object could answer differently each time.
      let copy: StandardModule
      try {
        copy = structuredClone(module)
      } catch {
        return { ok: false, errors: ['module: not plain data'] }
      }
      const code = typeof copy === 'object' && copy !== null ? (copy as { code?: unknown }).code : undefined
      if (typeof code !== 'string') return registry.install(copy)
      if (officialCodes.has(code)) return { ok: false, errors: [`code: ${code} is an official code and cannot be replaced`] }
      if (!mayDefine(code, installer)) return { ok: false, errors: [`code: ${code} may not be defined by this installer`] }
      return registry.install(copy)
    },
    uninstall (code, installer) {
      return !officialCodes.has(code) && mayDefine(code, installer) && registry.uninstall(code)
    }
  }
}

let shared: LiveRegistry | undefined

/** The one registry of this process, made on first use. */
export function liveRegistry (): LiveRegistry {
  shared ??= createLiveRegistry()
  return shared
}
