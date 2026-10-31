// What the rest of the browser asks to add or remove the integrations a site offers: one service over the runner and the
// removal, so the two never overlap.
import { createInstallEntryPoints } from './install-entry-points.js'
import type { InstallEntryDeps, InstallEntryPoints } from './install-entry-points.js'
import { createInstallRunner } from './install-runner.js'
import type { InstallRunDeps, InstallRunner } from './install-runner.js'
import { createIntegrationUpdates } from './integration-updates.js'
import type { IntegrationUpdates, UpdateExtras } from './integration-updates.js'
import { removeIntegration } from './remove-integration.js'
import type { RemoveDeps, RemoveResult } from './remove-integration.js'
import { createTurns } from './turns.js'

export interface IntegrationInstall extends InstallEntryPoints {
  /** Reads what a site offers, checks it, asks the person once, and adds what they agreed to. */
  readonly install: InstallRunner['install']
  /** Removes an installed integration (`<origin>#<declarationId>`) with everything its install put in the browser. A built-in is never removed. */
  readonly remove: (id: string) => Promise<RemoveResult>
  /** The look at what the installed integrations came from: a new version, a new publisher. Absent when the build was not given what it needs. */
  readonly updates?: IntegrationUpdates
}

export function createIntegrationInstall (deps: InstallRunDeps & Pick<RemoveDeps, 'endHost' | 'forgetKept'> & Pick<InstallEntryDeps, 'widgets'> & { readonly updateExtras?: UpdateExtras }): IntegrationInstall {
  const turns = createTurns()
  const updates = deps.updateExtras === undefined ? undefined : createIntegrationUpdates({ ...deps, ...deps.updateExtras }, turns)
  const { install } = createInstallRunner(updates === undefined ? deps : { ...deps, updates }, turns)
  return {
    install,
    ...(updates === undefined ? {} : { updates }),
    ...createInstallEntryPoints({ install: { install }, integrations: deps.integrations, ...(deps.widgets === undefined ? {} : { widgets: deps.widgets }) }),
    remove: async (id) => await turns(async () => await removeIntegration(deps, id))
  }
}
