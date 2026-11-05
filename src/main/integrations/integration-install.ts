// What the rest of the browser asks to add or remove the integrations a site offers: one service over the runner and the
// removal, so the two never overlap.
import { createCarriedUpdates } from './carried-extensions.js'
import { createInstalledIcons } from './installed-icons.js'
import type { InstalledIcons } from './installed-icons.js'
import { createInstallEntryPoints } from './install-entry-points.js'
import type { InstallEntryDeps, InstallEntryPoints } from './install-entry-points.js'
import { createInstallRunner } from './install-runner.js'
import type { InstallRunDeps, InstallRunner } from './install-runner.js'
import { createIntegrationUpdates } from './integration-updates.js'
import type { IntegrationUpdates, UpdateExtras } from './integration-updates.js'
import { holdsHere, leftoverOrigins, releaseIfLast, removeIntegration } from './remove-integration.js'
import type { Release, RemoveDeps, RemoveResult } from './remove-integration.js'
import { createTurns } from './turns.js'

export interface IntegrationInstall extends InstallEntryPoints {
  /** Reads what a site offers, checks it, asks the person once, and adds what they agreed to. */
  readonly install: InstallRunner['install']
  /** Removes an installed integration (`<origin>#<declarationId>`) with everything its install put in the browser. A built-in is never removed. */
  readonly remove: (id: string) => Promise<RemoveResult>
  /**
   * Lets go of what a site keeps only while it has an integration here (its libraries, the version the person kept the old one of, the files it ran from) once it has none. Safe to repeat.
   * A site that holds nothing here is answered at once, without a turn: an install that is asking its question holds the turn, and a Delete of another site must not wait for it.
   */
  readonly releaseIfLast: (origin: string) => Promise<Release>
  /** Releases every site that a Delete left with nothing but libraries or the files it ran from; the sites released. Run at the start, since nothing else asks again. */
  readonly releaseLeftovers: () => Promise<string[]>
  /** The look at what the installed integrations came from: a new version, a new publisher. Absent when the build was not given what it needs. */
  readonly updates?: IntegrationUpdates
  /** The vetted icons of the installed integrations, read from the files pinned for their sites. */
  readonly icons: InstalledIcons
}

/**
 * The standing look at a site also covers the extensions it carries, which have no row under `<origin>#<id>` among the integrations: the site's origin is
 * watched while either holds something from it, and the integrations' outcome stands when it is not 'none'.
 */
function withCarried (base: IntegrationUpdates, deps: InstallRunDeps, extras: UpdateExtras): IntegrationUpdates {
  const extensions = deps.siteExtensions
  if (extensions === undefined) return base
  const carried = createCarriedUpdates({ ...deps, siteExtensions: extensions, publisher: extras.publisher, paused: (origin) => extras.paused(origin, false), callerFor: extras.callerFor })
  return {
    ...base,
    origins: () => [...new Set([...base.origins(), ...carried.origins()])],
    check: async (origin, caller, signal) => {
      const first = await base.check(origin, caller, signal)
      if (first.outcome === 'stopped' || first.outcome === 'paused') return first
      const second = await carried.check(origin, caller, signal)
      return first.outcome === 'none' ? second : first
    }
  }
}

export function createIntegrationInstall (deps: InstallRunDeps & Pick<RemoveDeps, 'endHost' | 'refuseStarts' | 'allowStarts' | 'forgetKept'> & Pick<InstallEntryDeps, 'widgets'> & { readonly updateExtras?: UpdateExtras }): IntegrationInstall {
  const turns = createTurns()
  const extras = deps.updateExtras
  const removing = extras === undefined ? deps : { ...deps, updateKept: extras.kept }
  const releaseIfLastTurn = async (origin: string): Promise<Release> => {
    if (deps.integrations.privateSession) return 'stays'
    if (!await holdsHere(deps, origin)) return 'released'
    return await turns(async () => await releaseIfLast(removing, origin))
  }
  const base = extras === undefined ? undefined : createIntegrationUpdates({ ...deps, ...extras }, turns)
  const updates = base === undefined || extras === undefined ? undefined : withCarried(base, deps, extras)
  const icons = createInstalledIcons(deps.bundles)
  const { install } = createInstallRunner(updates === undefined ? { ...deps, icons } : { ...deps, icons, updates }, turns)
  return {
    install,
    icons,
    ...(updates === undefined ? {} : { updates }),
    ...createInstallEntryPoints({ install: { install }, integrations: deps.integrations, ...(deps.widgets === undefined ? {} : { widgets: deps.widgets }) }),
    remove: async (id) => await turns(async () => await removeIntegration(removing, id)),
    releaseIfLast: releaseIfLastTurn,
    releaseLeftovers: async () => {
      const released: string[] = []
      if (deps.integrations.privateSession) return released
      for (const origin of leftoverOrigins(deps.integrations.entries(), await deps.bundles.pinnedOrigins())) if (await releaseIfLastTurn(origin) === 'released') released.push(origin)
      return released
    }
  }
}
