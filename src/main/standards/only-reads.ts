// Whether a declaration can do no more than read, told from what the browser holds it to and never from what its script says of itself. Plain TypeScript: no Electron.
import type { Integration } from '../../contracts/index.js'
import { usesOf } from '../../integrations/dependency-graph.js'
import { effectiveHosting } from '../../loader/manifest/integrations.js'
import type { GroupSpec } from '../../standards/module-format.js'
import type { StandardRegistryView } from '../../standards/registry.js'

/**
 * Whether nothing `declaration` does can pay, sign or change anything: it runs as a Worker, which has no document, storage or network of its own, it declares no capability, and every function of every
 * code it uses is a read that reaches no Account. A code the registry does not hold is not known to be one that only reads.
 */
export function onlyReads (declaration: Integration, view: Pick<StandardRegistryView, 'lookup' | 'groupsFor' | 'functionsFor'>): boolean {
  if (effectiveHosting(declaration) !== 'worker' || Object.keys(declaration.capabilities ?? {}).length > 0) return false
  return usesOf(declaration).every(({ code }) => {
    const module = view.lookup(code)
    return module !== null && view.groupsFor(code).every((group) => (module.groups[group] as GroupSpec).section === 'read') &&
      view.functionsFor(code).every((fn) => module.functions[fn]?.effect !== 'account')
  })
}
