// What the rest of the browser asks to add or remove the integrations a site offers: one service over the runner and the
// removal, so the two never overlap.
import { createInstallEntryPoints } from './install-entry-points.js'
import type { InstallEntryDeps, InstallEntryPoints } from './install-entry-points.js'
import { createInstallRunner } from './install-runner.js'
import type { InstallRunDeps, InstallRunner } from './install-runner.js'
import { removeIntegration } from './remove-integration.js'
import type { RemoveDeps, RemoveResult } from './remove-integration.js'
import { createTurns } from './turns.js'

export interface IntegrationInstall extends InstallEntryPoints {
  /** Reads what a site offers, checks it, asks the person once, and adds what they agreed to. */
  readonly install: InstallRunner['install']
  /** Removes an installed integration (`<origin>#<declarationId>`) with everything its install put in the browser. A built-in is never removed. */
  readonly remove: (id: string) => Promise<RemoveResult>
}

export function createIntegrationInstall (deps: InstallRunDeps & Pick<RemoveDeps, 'endHost'> & Pick<InstallEntryDeps, 'widgets'>): IntegrationInstall {
  const turns = createTurns()
  const { install } = createInstallRunner(deps, turns)
  return {
    install,
    ...createInstallEntryPoints({ install: { install }, integrations: deps.integrations, ...(deps.widgets === undefined ? {} : { widgets: deps.widgets }) }),
    remove: async (id) => await turns(async () => await removeIntegration(deps, id))
  }
}
