// The steps of a Delete that concern the integrations a site added to the browser: the ones that take the ticked ones away, and the
// ones that make sure nothing else of what stays is forgotten with the site. What stays is every installed integration of the site
// until its own removal has run, in a private window too (whose listing is empty). No Electron: every dependency comes in, so the
// wiring runs under plain vitest. See README.md.
import type { Broker } from '../../broker/broker-contracts.js'
import { parsePrincipal, principalKind } from '../../broker/policy/principal.js'
import { restoreListGrant } from '../newtab/dashboard-commands.js'
import { holdsListGrant } from '../newtab/list-grant.js'
import { installedFrom, libraryIdsOf, providedBy } from '../integrations/install-entry-points.js'
import type { IntegrationInstall } from '../integrations/integration-install.js'
import type { IntegrationsService } from '../integrations/integrations-service.js'
import { NoRoomToProtect } from '../libraries/library-store.js'
import type { LibraryStore } from '../libraries/library-store.js'
import { ConnectionsNotRead, ConnectionsOwed } from '../wallet/connections.js'
import type { Connections } from '../wallet/connections.js'
import { Told, dashboardHeldStep, integrationsStep, keptDashboardStep, keptFilesStep, keptRecordsStep, releasedStep, removedConnectionsStep, removedFilesStep, removedFoldersStep, walletConnectionsStep } from './delete-site-data.js'
import type { DeleteStep, IntegrationRemoval, SetAsideDone } from './delete-site-data.js'
import type { Release } from '../integrations/remove-integration.js'
import { noteDeleteSpared } from '../integrations/unread-problems.js'

/** What a Delete says when the wallet could not read the file it forgets from: a second Delete cannot do better until the file is set aside, so it is not told to try again. */
export const CONNECTIONS_NOT_READ_WORDS = 'Orivon could not read the file that says which wallet connections you switched off, and could not write the forget down for later, so it did not forget the wallet connections and address choices of what you deleted. Set the file aside under Wallet > Connections first; a Delete of the site after that forgets them; Clear data with site settings forgets the site\'s own.'

/** What a Delete says when the wallet could not read that file but wrote the forget down: what was forgotten, what is owed, and what setting the file aside does to it. */
export const CONNECTIONS_OWED_DELETE_WORDS = 'Orivon could not read the file that says which wallet connections you switched off. It forgot the address choices of what you deleted and wrote down that its wallet connections are to be forgotten from the file at the first start that can read it. Setting the file aside under Wallet > Connections leaves them only in the copy kept beside it.'

/** Runs a forget of the wallet's; a file it could not read is told as one of the sentences above, after `owed` ran when the wallet wrote the forget down. Anything else fails the step by its name. */
function untilSetAside (forget: () => void, owed: () => void = () => {}): void {
  try {
    forget()
  } catch (error) {
    if (error instanceof ConnectionsOwed) {
      owed()
      throw new Told(CONNECTIONS_OWED_DELETE_WORDS)
    }
    if (error instanceof ConnectionsNotRead) throw new Told(CONNECTIONS_NOT_READ_WORDS)
    throw error
  }
}

/** The principals of integrations a Delete removed whose connections and address choices are not forgotten yet, by site. */
export type OwedPrincipals = Map<string, string[]>

export interface IntegrationStepsDeps {
  /** The ids of the integrations the person ticked to remove. */
  readonly chosen: readonly string[]
  /** The profile's registry. Read at each step: it is published after the shell exists. */
  readonly integrations: () => Pick<IntegrationsService, 'entries' | 'privateSession' | 'namedUnreadPrincipalsOf' | 'holdsUnreadable'> | undefined
  /** The principals of the site whose code kept something, the site's own included. */
  readonly principalsKeepingFor: (origin: string) => readonly string[]
  /** Names a principal's partitions anew, so what its code kept and what was cached for it is out of reach; with `keepId` the id of the site is not ended. */
  readonly forgetCodeFiles: (principal: string, options?: { readonly keepId?: boolean }) => Promise<void>
  /** Whether the person unticked the box that ends the site's id: the Delete then names the partitions anew and tells every integration the stamps, and ends no id. */
  readonly keepId?: boolean
  readonly connections: () => Pick<Connections, 'forget' | 'forgetPrincipals' | 'list'> | undefined
  /**
   * What this run still owes the wallet, kept by the caller beyond one Delete and in memory only. An entry goes once the wallet forgot the principals or wrote the
   * forget down (`ConnectionsOwed`: the wallet owns the debt then, pays it at the first start that reads its file and drops it when the file is set aside, so a record
   * made since is never forgotten by it). A file it could neither read nor write the forget down for, a failure of any other kind and a wallet not started yet leave
   * the entry to the next Delete of the site in this run, which forgets every principal of it but one installed again since: that one is the person's new integration.
   */
  readonly owed: OwedPrincipals
  /** Whether the person left the records of the site this version cannot read ticked: they are set aside, with a copy kept, before anything else is forgotten. */
  readonly setAsideChosen: boolean
  /** Sets the records kept for a site aside, taking back what they held. Without the release: the steps of the Delete do that. */
  readonly setAside: (origin: string) => Promise<SetAsideDone>
  /** The principals that hold a per-site address choice: `forget` keeps those of the principals it is told to keep, as it keeps their connections. */
  readonly choicePrincipals: () => readonly string[]
  /** The origins whose permissions step failed in this delete: their address choices stay with the grants. */
  readonly permissionsFailed: Set<string>
  readonly broker: () => Pick<Broker, 'use'> | undefined
  /** Called with the site when a step of this Delete spares what it would have forgotten, because a row this build cannot read may be the site's. */
  readonly spared: (origin: string) => void
  /** The removal an install is taken back by. */
  readonly remove: (id: string) => Promise<IntegrationRemoval>
  /** Lets go of what a site keeps only while it has an integration here, once none is left. */
  readonly releaseIfLast: (origin: string) => Promise<Release>
  /** Whether the folder the site's files were pinned in is there, which `releaseIfLast` lets go of with the last integration. */
  readonly holdsFiles: (origin: string) => Promise<boolean>
  /** Tells the packages that asked to hear of it which principals the Delete ended (`site-deleted-hook.ts`); never waited for. Absent: nothing is told. */
  readonly tell?: (ended: readonly string[]) => void
}

/**
 * The removal and the release a Delete asks of the install service, for `libraries`: the ones the Delete question named. The service is read when
 * it is asked, since it is published after the shell exists; a build that has none removes nothing and leaves the site as it is.
 */
export function installBackedDeps (install: () => Pick<IntegrationInstall, 'remove' | 'releaseIfLast' | 'holdsFiles'> | undefined, libraries: ReadonlySet<string>): Pick<IntegrationStepsDeps, 'remove' | 'releaseIfLast' | 'holdsFiles'> {
  return {
    remove: async (id) => await install()?.remove(id, libraries) ?? { ok: false, reason: 'not available' },
    releaseIfLast: async (origin) => await install()?.releaseIfLast(origin, libraries) ?? 'stays',
    holdsFiles: async (origin) => await install()?.holdsFiles(origin) ?? false
  }
}

/**
 * The libraries a Delete request may name: those it names that the site holds now, so a page can never name a library of another site, an
 * integration, or an id the browser did not show for this site. A private window holds none, and neither does a site that holds a row this build cannot read, unless the
 * Delete sets what is kept for it aside (`setAside`) and that frees it.
 */
export function namedLibraries (integrations: Pick<IntegrationsService, 'entries' | 'privateSession' | 'holdsUnreadable'> & Partial<Pick<IntegrationsService, 'keptHoldOf'>> | undefined, origin: string, named: readonly string[], setAside = false): ReadonlySet<string> {
  if (integrations === undefined) return new Set()
  const held = libraryIdsOf(integrations, origin, setAside)
  return new Set(named.filter((id) => held.has(id)))
}

/**
 * The shared copies (by hash) of the libraries a Delete leaves installed, which the step that forgets the site's use of shared libraries spares: all of
 * them while an integration of the site stays, and otherwise those the question did not name. A private window holds none.
 */
export function sparedCopies (integrations: Pick<IntegrationsService, 'entries' | 'privateSession'> | undefined, origin: string, chosen: readonly string[], libraries: ReadonlySet<string>): ReadonlySet<string> {
  if (integrations === undefined || integrations.privateSession) return new Set()
  const rows = installedFrom(integrations.entries(), origin)
  const stays = rows.some((row) => row.type !== 'library' && !chosen.includes(row.id))
  const copies = rows.flatMap((row) => row.type === 'library' && row.declaration?.type === 'library' && (stays || !libraries.has(row.id)) ? [row.declaration.hash] : [])
  return new Set(copies)
}

/**
 * What a Delete calls when one of its steps spares what it would have forgotten, because a row this build cannot read may be the site's. It notes the
 * Delete for the report the first time it is called, and not again: one Delete is one note, whichever steps spare. A Delete that spares nothing, or that
 * a refusal stopped before its steps, calls it never. `pastCapOnly` says of the site whether only readable entries past the most this version reads hold it,
 * which the note says in its own words.
 */
export function sparedNoter (pastCapOnly: (origin: string) => boolean = () => false): (origin: string) => void {
  let noted = false
  return (origin) => {
    if (noted) return
    noted = true
    noteDeleteSpared(origin, pastCapOnly(origin))
  }
}

export interface SharedLibrariesDeps {
  readonly integrations: () => Pick<IntegrationsService, 'entries' | 'privateSession' | 'holdsUnreadable' | 'blockedFiles'> | undefined
  readonly libraries: () => Pick<LibraryStore, 'forgetSite' | 'list'> | undefined
  /** The ids of the integrations the person ticked. */
  readonly chosen: readonly string[]
  /** The libraries the question named, as `namedLibraries` bounds them. */
  readonly named: ReadonlySet<string>
  /** Called with the site when the step leaves a shared copy the site was served alone. */
  readonly spared: (origin: string) => void
}

/** What the person is told when the list of shared libraries could not record a Delete at all: what stayed, and where the copies are listed. */
const NO_ROOM_TO_FORGET = 'The list of shared libraries had no room to record this, so it still names the site and keeps its copies. Libraries, under Integrations in Settings, lists them: Remove there takes a copy away, and says what to do if the list still has no room.'

/**
 * The step that takes the site out of the users of the shared copies it was served, sparing those of the libraries that stay installed. A site that
 * holds a row this build cannot read is left as it is: that row may be one of its libraries, or an integration that uses one, and its copy is not
 * told from the others. While a file of the registry cannot be used no library is removed, so every installed library's copy is spared and the site leaves the
 * others. A list with no room to protect what dropping the site takes out keeps those entries with no site (`forgetSite`); one that cannot be written at
 * all is not changed, and the person is told so and where the copies are listed, never that the Delete finished.
 */
export function sharedLibrariesStep (deps: SharedLibrariesDeps): DeleteStep {
  return {
    name: 'shared libraries',
    run: async (origin) => {
      const registry = deps.integrations()
      const libraries = deps.libraries()
      if (registry?.holdsUnreadable(origin) === true) {
        // An integration of the site that stays keeps its copies whatever the entry is: only a copy the Delete would have let go of is spared for the entry.
        const staying = sparedCopies(registry, origin, deps.chosen, new Set(installedFrom(registry.entries(), origin).map(({ id }) => id)))
        if (libraries?.list().some((copy) => copy.usedBy.includes(origin) && !staying.has(copy.sha256)) === true) deps.spared(origin)
        return
      }
      const forget = async (spare: ReadonlySet<string>): Promise<void> => {
        try {
          await libraries?.forgetSite(origin, spare)
        } catch (error) {
          throw error instanceof NoRoomToProtect ? new Told(NO_ROOM_TO_FORGET) : error
        }
      }
      // A file of the registry that cannot be used makes every removal refuse, so each library the site has stays installed whatever the question named: its copy is
      // spared, and the site still leaves the users of every copy no installed library keeps. Nothing is spared for a row that may be unread, so `spared` is not called.
      if ((registry?.blockedFiles().length ?? 0) > 0) return await forget(sparedCopies(registry, origin, [], new Set()))
      await forget(sparedCopies(registry, origin, deps.chosen, deps.named))
    }
  }
}

/** The principals of the integrations of `origin` that are installed now. */
export function installedPrincipalsOf (integrations: Pick<IntegrationsService, 'entries'> | undefined, origin: string): string[] {
  return installedFrom(integrations?.entries() ?? [], origin).flatMap(({ principal }) => principal === undefined ? [] : [principal])
}

/** Whether `principal` is the site's own or one of the site's integrations: a Delete ends no other site's principal. */
function isOfSite (origin: string, principal: string): boolean {
  if (principal === origin) return true
  const parsed = parsePrincipal(principal)
  return parsed?.kind === 'integration' && parsed.origin === origin
}

export interface IntegrationSteps {
  /** Sets aside the records of the site this version cannot read, when the question left them ticked. Runs first: every step after it reads what the records hold. */
  readonly keptRecords: DeleteStep
  /** Notes whether the site held the list its dashboard reads, before the permissions step takes the site's grants: only what it held is given back. Runs first. */
  readonly dashboardHeld: DeleteStep
  /** Forgets what the site's own code kept, never what an installed integration kept: its removal lets go of that. */
  readonly keptFiles: DeleteStep
  /** Forgets how the site was connected to the wallet, and the address choices of the site and of its integrations that are not installed. */
  readonly walletConnections: DeleteStep
  /** Removes the ticked integrations. */
  readonly integrations: DeleteStep
  /** Lets go of the libraries, the files and the kept version of a site that has no integration left here. */
  readonly released: DeleteStep
  /** Forgets the connections and address choices of the ticked integrations that went, which the wallet step spared while they were installed. */
  readonly removedConnections: DeleteStep
  /** Says so when what a removed integration kept could not be made unreachable. */
  readonly removedFiles: DeleteStep
  /** Says so when the files folder of a removed integration could not be deleted. */
  readonly removedFolders: DeleteStep
  /** Tells the packages' main sides which principals the Delete ended, once the removals are over. Never fails and never waits: nothing a package does reaches the Delete. */
  readonly packagesTold: DeleteStep
  /** Gives the dashboard that stays in use the list the permissions step took from its origin, when the site held it. */
  readonly keptDashboard: DeleteStep
}

/**
 * The steps, for what the person ticked. An integration that stays keeps what it holds under its own principal; the few things filed
 * under the site's origin that it uses are given back (`keptDashboard`). An integration whose removal was ticked but refused is still installed, so it keeps
 * its choices too, and the Delete is reported as failed.
 */
export function integrationSteps (deps: IntegrationStepsDeps): IntegrationSteps {
  const installed = (origin: string) => installedFrom(deps.integrations()?.entries() ?? [], origin)
  // What a row or a record this build cannot read names for the site is installed too: its principal's files and choices are spared, and when one names the site and no
  // integration the principals of the site cannot be told apart, so no integration's are forgotten. One that names no site is no site's, so it spares none.
  const unread = (origin: string) => deps.integrations()?.namedUnreadPrincipalsOf(origin) ?? { principals: [], unnamed: false }
  const readablePrincipals = (origin: string): string[] => installedPrincipalsOf(deps.integrations(), origin)
  const installedPrincipals = (origin: string): string[] => [...readablePrincipals(origin), ...unread(origin).principals]
  const unnamedRow = (origin: string): boolean => unread(origin).unnamed
  // Whether a principal is spared only because of a row this build cannot read: one the row names, or any integration's while a row names none.
  const sparedByUnread = (origin: string, principal: string): boolean => !readablePrincipals(origin).includes(principal) && (unread(origin).principals.includes(principal) || (unnamedRow(origin) && principalKind(principal) === 'integration'))
  // After the removals: the site stays only because a row this build cannot read may be its own, with no integration of it left to say so,
  // and the libraries it holds or the files it ran from are what the release spares.
  const leavesSpared = async (origin: string): Promise<boolean> => {
    const registry = deps.integrations()
    if (registry === undefined || registry.privateSession || !registry.holdsUnreadable(origin)) return false
    const rows = installed(origin)
    return rows.every((row) => row.type === 'library') && (rows.length > 0 || await deps.holdsFiles(origin))
  }
  const listed = (origin: string) => {
    const registry = deps.integrations()
    return registry === undefined ? [] : providedBy(registry, origin)
  }
  const filesRemain = new Set<string>()
  const foldersRemain = new Set<string>()
  // The origins whose removal wrote the forget of an integration's wallet connections down: the removal made it, so the step below tells the person and forgets nothing again.
  const walletOwed = new Set<string>()
  const listHeld = new Set<string>()
  // The principals this Delete's steps ended, by site: those whose kept files the step below forgot, and those of the integrations the removals took. What a package's main side is told once the removals are over.
  const keptEnded = new Map<string, string[]>()
  const removedEnded = new Map<string, string[]>()
  return {
    keptRecords: keptRecordsStep(deps.setAsideChosen, deps.setAside),
    dashboardHeld: dashboardHeldStep((origin) => {
      const broker = deps.broker()
      if (broker !== undefined && holdsListGrant(broker.use.granted(origin))) listHeld.add(origin)
      else listHeld.delete(origin)
    }),
    keptFiles: keptFilesStep({
      principalsOf: (origin) => {
        const keeping = deps.principalsKeepingFor(origin)
        if (keeping.some((principal) => sparedByUnread(origin, principal))) deps.spared(origin)
        const readable = readablePrincipals(origin)
        const forgotten = keeping.filter((principal) => !readable.includes(principal) && !sparedByUnread(origin, principal))
        keptEnded.set(origin, forgotten)
        return forgotten
      },
      forget: async (principal) => { await deps.forgetCodeFiles(principal, deps.keepId === true ? { keepId: true } : {}) }
    }),
    // Forgetting a choice while its grant stays would hand the integration the main address.
    walletConnections: walletConnectionsStep((origin) => {
      const connections = deps.connections()
      // What `forget` keeps of a principal is its connections and marks (the records) and its address choices.
      const held = [...connections?.list().map(({ principal }) => principal) ?? [], ...deps.choicePrincipals()]
      if (held.some((principal) => principal.startsWith(`integration:${origin}#`) && sparedByUnread(origin, principal))) deps.spared(origin)
      // The site's own choices go; the integrations' stay, since which of them are installed cannot be told. Not a failure: every Delete is the same.
      untilSetAside(() => {
        if (unnamedRow(origin)) connections?.forgetPrincipals([origin])
        else connections?.forget(origin, installedPrincipals(origin))
      })
    }, deps.permissionsFailed),
    integrations: integrationsStep({
      providedBy: listed,
      chosen: deps.chosen,
      remove: deps.remove,
      removed: (origin, { principal }, result) => {
        // The removal forgets the wallet's records of the principal itself. A principal it wrote the forget down for is not owed again: a second entry would only repeat the first.
        if (principal !== undefined) removedEnded.set(origin, [...removedEnded.get(origin) ?? [], principal])
        if (result.walletOwed === true) walletOwed.add(origin)
        else if (principal !== undefined) deps.owed.set(origin, [...new Set([...deps.owed.get(origin) ?? [], principal])])
        if (result.keptFilesRemain === true) filesRemain.add(origin)
        if (result.folderRemains === true) foldersRemain.add(origin)
      }
    }),
    released: releasedStep(async (origin) => {
      const released = await deps.releaseIfLast(origin)
      if (released === 'stays' && await leavesSpared(origin)) deps.spared(origin)
      return released
    }),
    removedConnections: removedConnectionsStep((origin) => {
      const told = walletOwed.delete(origin)
      const owed = deps.owed.get(origin) ?? []
      const connections = deps.connections()
      if (owed.length > 0 && connections !== undefined) {
        // An integration installed again since is the person's new one: what its connections hold is not what the removal before owed.
        const installedNow = installedPrincipals(origin)
        const principals = owed.filter((principal) => !installedNow.includes(principal))
        if (principals.length > 0) untilSetAside(() => { connections.forgetPrincipals(principals) }, () => { deps.owed.delete(origin) })
        deps.owed.delete(origin)
      }
      // Told after the forgets of the others, so that a Delete says it once whichever of them was written down.
      if (told) throw new Told(CONNECTIONS_OWED_DELETE_WORDS)
    }),
    removedFiles: removedFilesStep(filesRemain),
    removedFolders: removedFoldersStep(foldersRemain),
    packagesTold: {
      name: 'packages told of the Delete',
      run: (origin) => {
        const own = keptEnded.get(origin) ?? []
        const gone = removedEnded.get(origin) ?? []
        keptEnded.delete(origin)
        removedEnded.delete(origin)
        const registry = deps.integrations()
        // A private window keeps nothing under an earlier version's principals.
        if (deps.tell === undefined || registry?.privateSession === true) return
        // The id box covers the site's id and what is held for the site, so unticked it leaves the site's own principal and those of its kept files out. An integration the Delete removed ended its principal whatever the box says. With no registry to read, which integrations stay cannot be told: only the site's own principal is told then.
        const siteOwn = deps.keepId === true ? [] : registry === undefined ? [origin] : [origin, ...own]
        // The site's own principal ends with its grants. An integration that is installed now, whether its removal was refused or a row this build cannot read names it, keeps what it holds. No other site's principal is told, whatever a step listed.
        const stays = new Set(installedPrincipals(origin))
        const ended = [...new Set([...siteOwn, ...gone])].filter((principal) => !stays.has(principal) && isOfSite(origin, principal))
        if (ended.length === 0) return
        try {
          deps.tell(ended)
        } catch {
          // The door never throws; whatever a package does with what it is told is not the Delete's.
        }
      }
    },
    keptDashboard: keptDashboardStep((origin) => {
      const registry = deps.integrations()
      const broker = deps.broker()
      // A list the person had switched off stays off.
      if (listHeld.delete(origin) && registry !== undefined && broker !== undefined) restoreListGrant(broker, registry.entries(), origin, registry.privateSession ? 'this-time' : 'remembered')
    })
  }
}

/**
 * The two kinds of step that can spare what a row this build cannot read may own, built over one `sparedNoter`: a Delete that spares in both says
 * so once. The runner builds them through here, so the report cannot lose the note by wiring one of them to nothing.
 */
export function stepsThatSpare (deps: Omit<IntegrationStepsDeps, 'spared' | 'integrations'> & { readonly pastCapOnly: (origin: string) => boolean, readonly integrations: () => (Pick<IntegrationsService, 'namedUnreadPrincipalsOf'> & NonNullable<ReturnType<SharedLibrariesDeps['integrations']>>) | undefined }, shared: Pick<SharedLibrariesDeps, 'libraries' | 'named'>): { readonly integration: IntegrationSteps, readonly sharedLibraries: DeleteStep } {
  const spared = sparedNoter(deps.pastCapOnly)
  return {
    integration: integrationSteps({ ...deps, spared }),
    sharedLibraries: sharedLibrariesStep({ integrations: deps.integrations, chosen: deps.chosen, spared, ...shared })
  }
}
