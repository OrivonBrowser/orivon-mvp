// Lets an end-to-end spec describe the built-ins a build ships and read the registry back, from Node code already in the
// process (Playwright's `evaluate()`). A spec needs a controlled set of built-ins to prove what the Integrations page does
// with them; the ones a build ships are the browser's own. Never wired to a page, an IPC channel or a preload, and compiled
// out of an ordinary build: the same flag and reasoning as ./dev-grant.ts. scripts/check-dev-grant-absent.mjs looks for
// `__orivonDevIntegrations`.
import type { NewBuiltIn } from '../../integrations/registry-edit.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import type { IntegrationsService } from '../integrations/integrations-service.js'

declare const __ORIVON_DEV_GRANT_ENABLED__: boolean | undefined
const SEAM_ENABLED = typeof __ORIVON_DEV_GRANT_ENABLED__ !== 'undefined' && __ORIVON_DEV_GRANT_ENABLED__ === true

export interface DevIntegrationsHook {
  /** Describes built-ins as the browser does at start: a row already there keeps the person's choices. */
  seedBuiltIns: (builtIns: readonly NewBuiltIn[]) => void
  entries: () => readonly IntegrationEntry[]
}

declare global {
  var __orivonDevIntegrations: DevIntegrationsHook | undefined
}

export function devIntegrationsHook (service: IntegrationsService): DevIntegrationsHook {
  return {
    seedBuiltIns: (builtIns) => { service.seedBuiltIns(builtIns) },
    entries: () => service.entries()
  }
}

/** Puts the hook on `globalThis` in a build that carries the seam. */
export function exposeIntegrationsForTests (service: IntegrationsService): void {
  if (!SEAM_ENABLED) return
  globalThis.__orivonDevIntegrations = devIntegrationsHook(service)
}
