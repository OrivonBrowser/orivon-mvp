// What the rest of the browser asks to add or remove the integrations a site offers: one service over the runner and the
// removal, so the two never overlap.
import type { BuiltInCarried } from './built-in-carry.js'
import type { ResolverRows } from './pending-rows.js'
import { originFromUrl } from '../../broker/policy/origin.js'
import type { Integration } from '../../contracts/index.js'
import { createCarriedUpdates } from './carried-extensions.js'
import { createCarriedOffers } from './carried-offers.js'
import type { CarriedOffers } from './carried-offers.js'
import type { DialogCaller } from '../consent/request-grant.js'
import { readingAs } from '../route/read-way.js'
import type { PageWay } from '../route/route-state.js'
import type { ShippedLook } from './icon-vetting.js'
import { createInstalledIcons } from './installed-icons.js'
import { createRowIcons } from './row-icons.js'
import type { RowIcons } from './row-icons.js'
import type { InstalledIcons } from './installed-icons.js'
import { createInstallEntryPoints, installedFrom, libraryIdsOf } from './install-entry-points.js'
import type { InstallEntryDeps, InstallEntryPoints } from './install-entry-points.js'
import { createInstallRunner } from './install-runner.js'
import type { CarriedRow } from './registry-assembly.js'
import type { InstallRunDeps, InstallRunner } from './install-runner.js'
import { createIntegrationUpdates } from './integration-updates.js'
import type { IntegrationUpdates, UpdateExtras } from './integration-updates.js'
import type { PackageNames } from './package-names.js'
import { releaseIfLast, releaseWithoutTurn, removeIntegration } from './remove-integration.js'
import type { Release, RemoveDeps, RemoveResult } from './remove-integration.js'
import { createTurns } from './turns.js'
import type { Turns } from './turns.js'

export interface IntegrationInstall extends InstallEntryPoints {
  /** Reads what a site offers, checks it, asks the person once, and adds what they agreed to. */
  readonly install: InstallRunner['install']
  /**
   * Removes an installed integration (`<origin>#<declarationId>`) with everything its install put in the browser, and everything its principal holds: its grants, its files folder and its host's storage, so that adding it again asks again. A built-in is never removed.
   * `known` is the libraries of its site a Delete was answered for: a library added after is not released with the site (`releaseIfLast`). Without it,
   * the libraries the site holds when the removal is asked for: one an install adds while the removal waits its turn is not released.
   * A removal asked for without `known` tells the packages' main sides that the principal ended (`tellEnded`), and so does the removal of a replaced version of a package; a Delete tells them itself, with the principals of the whole site.
   */
  readonly remove: (id: string, known?: ReadonlySet<string>) => Promise<RemoveResult>
  /**
   * Lets go of what a site keeps only while it has an integration here (its libraries, the version the person kept the old one of, the files it ran from) once it has none. Safe to repeat.
   * A site that keeps an integration, or holds nothing here, is answered at once, without a turn: an install that is asking its question holds the turn, and a Delete of another site must not wait for it.
   * A Delete passes the libraries of the site it was answered for as `known`: one an install added while the release waited its turn is left, with the site's entry off the list of releases owed.
   */
  readonly releaseIfLast: (origin: string, known?: ReadonlySet<string>) => Promise<Release>
  /** Whether the folder the site's files were pinned in is there: what `releaseIfLast` lets go of beside the libraries. */
  readonly holdsFiles: (origin: string) => Promise<boolean>
  /**
   * Runs `run` in a turn of its own, once the installs, updates and removals asked before it have finished and with none running: for a pass that judges what the broker holds against the rows, since an install
   * writes an integration's grants before it lists the row and the pass would read them as grants of no row. It never holds the turn for a person's answer.
   */
  readonly betweenInstalls: <T>(run: () => Promise<T>) => Promise<T>
  /** Writes the site down as owed a release, for `releaseLeftovers` to try at the next start, when a release was refused before it could. False when it could not be written, and in a private window. */
  readonly oweRelease?: (origin: string) => boolean
  /**
   * Writes `origin` down as owed a release before records that hold it are set aside, so a set-aside cut short before its release is made is finished by the next start, which asks again
   * of every site on the list. Returns what takes the entry off again when nothing was set aside; undefined when the site is on the list already, the entry could not be written, or
   * this is a private window.
   */
  readonly oweBeforeSetAside: (origin: string) => (() => void) | undefined
  /**
   * Tries again the release of every site that is owed one (`releaseIfLast` answered `stuck` or was cut short, or an install was cut short with files pinned for a site that held no row); the sites released. Run at the start, since nothing else asks again.
   * Nothing is released by what the registry holds, and nothing of a site whose rows were not read whole: one that holds a row this build cannot read, or any site while a row that names no site is kept.
   */
  readonly releaseLeftovers: () => Promise<string[]>
  /** The look at what the installed integrations came from: a new version, a new publisher. Absent when the build was not given what it needs. */
  readonly updates?: IntegrationUpdates
  /** The vetted icons of the installed integrations, read from the files pinned for their sites. */
  readonly icons: InstalledIcons
  /** The icons of the installed tunnels, held for what lists tunnels without waiting. */
  readonly tunnelIcons?: RowIcons
  /** What a package's site carries that no start adds and whether each is added, for the package's page to offer Add. */
  readonly carriedOffers?: CarriedOffers['of']
  /** Which site holds which package name on this profile: what an install keeps and the shelf of packages reads. */
  readonly packageNames: PackageNames
  /** The declarations of the integrations the build's list of packets adds, as the build embedded them: what the build carries, which a registry may hold no row of (a private window keeps out what the person did not allow there). */
  readonly listedDeclarations?: readonly Integration[]
  /** The picture one of those is drawn with once it is installed, read from the files the build carries. */
  readonly listedIcon?: (declaration: Integration) => Promise<string | undefined>
  /** The rows of the packets in that list that took over from rows an earlier build kept in the load order, for what the person kept of those to be carried to them once. */
  readonly rowCarries?: readonly CarriedRow[]
  /** Whether a bundle hash is the one of a packet this build carries for the origin (`../preinstalled/listed.ts`). */
  readonly carriedPacket?: (origin: string, bundleHash: string) => boolean
  /** The built-in rows of earlier versions that rows of the packets took over, with the principals the two run as (`built-in-carry.ts`). */
  readonly builtInCarries?: readonly BuiltInCarried[]
  /** Settles, and never rejects, once the start's pass has added the packages the build carries; web pages wait for it. */
  readonly firstPass?: Promise<unknown>
  /**
   * Settles, and never rejects, once the start has put back what the installed integrations had, or has failed to: what reads the integrations
   * before then waits for it. Absent: nothing is being put back.
   */
  readonly putBack?: Promise<unknown>
  /** The name resolvers the build's packets add that the profile has not added: what Name resolution lists, with Try again and the place of the engine row. Absent before the packets are tried, and in a build with none. */
  readonly resolverRows?: ResolverRows
}

/**
 * The standing look at a site also covers the extensions it carries, which have no row under `<origin>#<id>` among the integrations: the site's origin is
 * watched while either holds something from it, and the integrations' outcome stands when it is not 'none'.
 */
function withCarried (base: IntegrationUpdates, deps: InstallRunDeps, extras: UpdateExtras): IntegrationUpdates {
  const extensions = deps.siteExtensions
  if (extensions === undefined) return base
  const carried = createCarriedUpdates({ ...deps, siteExtensions: extensions, publisher: extras.publisher, paused: extras.paused, callerFor: extras.callerFor })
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

export function createIntegrationInstall (deps: InstallRunDeps & Pick<RemoveDeps, 'endHost' | 'refuseStarts' | 'allowStarts' | 'forgetKept' | 'forgetWallet' | 'forgetFiles' | 'forgetOwed' | 'forgetIds' | 'tellEnded' | 'owed' | 'accountServed'> & Pick<InstallEntryDeps, 'widgets'> & { readonly updateExtras?: UpdateExtras, readonly turns?: Turns, readonly shipped?: () => Promise<ShippedLook>, readonly carriedPacket?: IntegrationInstall['carriedPacket'], /** How the page or tab an install is asked from leaves; undefined when it is no website's. Absent, none is told. */ readonly wayOf?: (caller: DialogCaller | undefined) => PageWay | undefined }): IntegrationInstall {
  const turns = deps.turns ?? createTurns()
  const extras = deps.updateExtras
  // A Delete tells the packages the principals of the whole site itself (`packagesTold`), so the removals it asks for tell nothing; a removal asked for without `known` and the removal of a replaced version tell the principal they end.
  const { tellEnded, ...untold } = deps
  const removing = extras === undefined ? untold : { ...untold, updateKept: extras.kept }
  const removingTold = tellEnded === undefined ? removing : { ...removing, tellEnded }
  // `stillOwed` is read when the turn comes: an install that held it may have taken the site off the list, and what the person just added is not released.
  const releaseIfLastTurn = async (origin: string, stillOwed: () => boolean = () => true, known?: ReadonlySet<string>): Promise<Release> =>
    await releaseWithoutTurn(deps, origin) ?? await turns(async () => stillOwed() ? await releaseIfLast(removing, origin, known) : 'stays')
  const base = extras === undefined ? undefined : createIntegrationUpdates({ ...deps, ...extras }, turns)
  const updates = base === undefined || extras === undefined ? undefined : withCarried(base, deps, extras)
  const icons = createInstalledIcons(deps.bundles, deps.carriedPacket, deps.shipped)
  // Runs inside the install's own turn, so it takes the removal's steps and not `remove`, which waits for the turn.
  const replace = async (origin: string): Promise<boolean> => {
    const known = libraryIdsOf(deps.integrations, origin)
    for (const entry of installedFrom(deps.integrations.entries(), origin)) {
      // The replaced version's origin is never the installing one (`holdsName`), so this never tells a principal that stays installed.
      if (!(await removeIntegration(removingTold, entry.id, known)).ok) return false
    }
    await releaseIfLast(removing, origin, known)
    return !deps.integrations.entries().some((entry) => entry.origin === origin)
  }
  const addresses = extras?.addressesHeld === undefined ? {} : { addressesHeld: extras.addressesHeld }
  const runner = createInstallRunner(updates === undefined ? { ...deps, ...addresses, icons, replace } : { ...deps, ...addresses, icons, replace, updates }, turns)
  // Everything an install reads (the site's manifest and files, its score, a catalogue's feed, who publishes it) leaves as the page that asked for it does, whatever other tabs show the site.
  const install: InstallRunner['install'] = async (request) => {
    const way = deps.wayOf?.(request.caller)
    // The page is gone, so nobody can say how it left, and nobody waits for the answer.
    if (way === 'unknown') return { outcome: 'cancelled' }
    return await readingAs(way, async () => await runner.install(request), originFromUrl(request.hintedUrl))
  }
  const offers = createCarriedOffers({ ...deps, ...(extras === undefined ? {} : { paused: extras.paused }) })
  return {
    install,
    icons,
    tunnelIcons: createRowIcons(deps.integrations, icons, (entries) => entries.filter((row) => !row.builtIn && row.type === 'tunnel')),
    carriedOffers: offers.of,
    packageNames: deps.packageNames,
    ...(updates === undefined ? {} : { updates }),
    ...createInstallEntryPoints({ install: { install }, integrations: deps.integrations, ...(deps.widgets === undefined ? {} : { widgets: deps.widgets }) }),
    remove: async (id, known) => {
      // Read before the turn: an install that holds it may add a library of the site, which this removal was not asked for.
      const origin = deps.integrations.entries().find((entry) => entry.id === id)?.origin
      const asked = known ?? (origin === undefined ? undefined : libraryIdsOf(deps.integrations, origin))
      return await turns(async () => await removeIntegration(known === undefined ? removingTold : removing, id, asked))
    },
    releaseIfLast: async (origin, known) => await releaseIfLastTurn(origin, undefined, known),
    holdsFiles: async (origin) => await deps.bundles.holdsFiles(origin),
    betweenInstalls: async (run) => await turns(async () => await run()),
    oweBeforeSetAside: (origin) => {
      const owed = deps.owed
      if (owed === undefined || deps.integrations.privateSession || owed.holds(origin) || !owed.add(origin)) return undefined
      return () => { owed.drop(origin) }
    },
    oweRelease: (origin) => !deps.integrations.privateSession && deps.owed?.add(origin) === true,
    releaseLeftovers: async () => {
      const released: string[] = []
      const owed = deps.owed
      if (owed === undefined || deps.integrations.privateSession) return released
      for (const origin of owed.list()) {
        // A site is released only when the rows of the site were read whole: one that holds a row this build cannot read waits for a start that can read it.
        if (!deps.integrations.loadedWholeFor(origin)) continue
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
