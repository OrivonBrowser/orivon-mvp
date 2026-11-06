// What the rest of the browser asks to add or remove the integrations a site offers: one service over the runner and the
// removal, so the two never overlap.
import { createCarriedUpdates } from './carried-extensions.js'
import { createInstallEntryPoints } from './install-entry-points.js'
import type { InstallEntryDeps, InstallEntryPoints } from './install-entry-points.js'
import { createInstallRunner } from './install-runner.js'
import type { InstallRunDeps, InstallRunner } from './install-runner.js'
import { createIntegrationUpdates } from './integration-updates.js'
import type { IntegrationUpdates, UpdateExtras } from './integration-updates.js'
import { releaseIfLast, releaseWithoutTurn, removeIntegration } from './remove-integration.js'
import type { Release, RemoveDeps, RemoveResult } from './remove-integration.js'
import { createTurns } from './turns.js'

export interface IntegrationInstall extends InstallEntryPoints {
  /** Reads what a site offers, checks it, asks the person once, and adds what they agreed to. */
  readonly install: InstallRunner['install']
  /** Removes an installed integration (`<origin>#<declarationId>`) with everything its install put in the browser. A built-in is never removed. */
  readonly remove: (id: string) => Promise<RemoveResult>
  /**
   * Lets go of what a site keeps only while it has an integration here (its libraries, the version the person kept the old one of, the files it ran from) once it has none. Safe to repeat.
   * A site that keeps an integration, or holds nothing here, is answered at once, without a turn: an install that is asking its question holds the turn, and a Delete of another site must not wait for it.
   */
  readonly releaseIfLast: (origin: string) => Promise<Release>
  /**
   * Tries again the release of every site that is owed one (`releaseIfLast` answered `stuck` or was cut short, or an install was cut short with files pinned for a site that held no row); the sites released. Run at the start, since nothing else asks again.
   * Nothing is released by what the registry holds, and nothing at all when the rows were not read whole.
   */
  readonly releaseLeftovers: () => Promise<string[]>
  /** The look at what the installed integrations came from: a new version, a new publisher. Absent when the build was not given what it needs. */
  readonly updates?: IntegrationUpdates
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

export function createIntegrationInstall (deps: InstallRunDeps & Pick<RemoveDeps, 'endHost' | 'refuseStarts' | 'allowStarts' | 'forgetKept' | 'owed'> & Pick<InstallEntryDeps, 'widgets'> & { readonly updateExtras?: UpdateExtras }): IntegrationInstall {
  const turns = createTurns()
  const extras = deps.updateExtras
  const removing = extras === undefined ? deps : { ...deps, updateKept: extras.kept }
  // `stillOwed` is read when the turn comes: an install that held it may have taken the site off the list, and what the person just added is not released.
  const releaseIfLastTurn = async (origin: string, stillOwed: () => boolean = () => true): Promise<Release> =>
    await releaseWithoutTurn(deps, origin) ?? await turns(async () => stillOwed() ? await releaseIfLast(removing, origin) : 'stays')
  const base = extras === undefined ? undefined : createIntegrationUpdates({ ...deps, ...extras }, turns)
  const updates = base === undefined || extras === undefined ? undefined : withCarried(base, deps, extras)
  const { install } = createInstallRunner(updates === undefined ? deps : { ...deps, updates }, turns)
  return {
    install,
    ...(updates === undefined ? {} : { updates }),
    ...createInstallEntryPoints({ install: { install }, integrations: deps.integrations, ...(deps.widgets === undefined ? {} : { widgets: deps.widgets }) }),
    remove: async (id) => await turns(async () => await removeIntegration(removing, id)),
    releaseIfLast: async (origin) => await releaseIfLastTurn(origin),
    releaseLeftovers: async () => {
      const released: string[] = []
      const owed = deps.owed
      if (owed === undefined || deps.integrations.privateSession || !deps.integrations.loadedWhole) return released
      for (const origin of owed.list()) {
        try {
          if (await releaseIfLastTurn(origin, () => owed.list().includes(origin)) === 'released') released.push(origin)
        } catch (error) {
          console.warn(`[integrations] the release of ${origin} could not be finished: ${String(error)}`)
        }
      }
      return released
    }
  }
}
