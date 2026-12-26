// Removes an installed integration with everything its install put in the browser: its host first, then what its principal holds in the
// broker (the ledger's grants, its handles, its registration and its code grants) and in the wallet (its connections and its Account
// grants, written down for the wallet's next start when it is not running), its rows and record, the standard it defined, the partitions its code kept in (named anew), its own files folder, what the browser still had to tell it
// of the spaces it retired, what the packages' main sides hear of its principal's end and, with the last integration of its site, the site's files it ran from. A built-in is never removed: it can be turned off.
import type { Broker } from '../../broker/broker-contracts.js'
import type { BrokerUseMethods } from '../../broker/use-contracts.js'
import type { Principal } from '../../broker/policy/principal.js'
import { noteProblem } from '../diagnostics/problem-hook.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import type { LiveRegistry } from '../standards/live-registry.js'
import type { IntegrationBundles } from './integration-bundles.js'
import type { IntegrationsService } from './integrations-service.js'
import { isChoiceRow } from './link-scheme-rows.js'
import { HELD_FOR_RUN, blockedWords } from './blocked-lists.js'
import { isKept } from './registry-store.js'
import type { ReleasesOwed } from './releases-owed.js'
import type { UpdateKept } from './update-kept.js'

/** `list-unreadable`: a file of the registry is there and cannot be used, so the rows and the record would be left for a reinstall to inherit. */
export type RemoveRefusal = 'unknown' | 'built-in' | 'private-session' | 'host-running' | 'not-saved' | 'list-unreadable'

export type RemoveResult =
  /**
   * `keptFilesRemain`: the partitions the integration's code kept in could not be named anew. `folderRemains`: its files folder could not be deleted. Either way it is removed,
   * and a retry finds nothing to try again. `walletOwed`: the wallet was not running, or could not read its connections file, so the forget of the integration's connections and
   * Account grants is written down and made at the first start that can; a removal is never refused for a wallet that is not up.
   */
  | { readonly ok: true, readonly bundleReleased: boolean, readonly keptFilesRemain?: true, readonly folderRemains?: true, readonly walletOwed?: true }
  /** `words` is set for `list-unreadable`: what Orivon cannot use and the ways out (`blockedWords`). */
  | { readonly ok: false, readonly reason: RemoveRefusal, readonly words?: string }

/**
 * What the wallet did with the records of a principal: forgot them, or could not (it was not running, or could not read its connections file) and wrote the forget down
 * for the first start that can (`owed`); `not-running` when it was not running and the forget was not to be written down (a library's, which calls nothing).
 */
export type WalletForget = 'forgotten' | 'owed' | 'not-running'

export interface RemoveDeps {
  readonly integrations: Pick<IntegrationsService, 'entries' | 'privateSession' | 'loadedWholeFor' | 'holdsUnreadable' | 'uninstall' | 'blockedFiles' | 'noteBlocked'>
  readonly bundles: Pick<IntegrationBundles, 'release' | 'holdsFiles'>
  readonly registry: Pick<LiveRegistry, 'uninstall'>
  readonly use: Pick<BrokerUseMethods, 'forgetPrincipal' | 'forgetCodeEverywhere'>
  /** Forgets what the principal holds in the broker's one grant ledger: its capability grants (each revoked, closing what it authorised), its handles, what the person picked for it, its registration and its version floor. Never the site that offers it. */
  readonly broker: Pick<Broker, 'forgetOrigin'>
  /**
   * Forgets what the principal holds in the wallet: its connection records, switch-offs and address choices, and what it may use of an Account. Never the site's, nor another declaration's.
   * A wallet that is not running has the forget written down for its next start when `oweIfDown`, and answers `not-running` and writes nothing when not.
   * Throws when the connections could be neither forgotten nor written down for a later start.
   */
  readonly forgetWallet: (principal: Principal, oweIfDown: boolean) => WalletForget
  /** What removing an Account ends, read before its host stops: the returned step ends it once the row is gone. Absent, or for another type, nothing. */
  readonly accountServed?: (entryId: string) => Promise<() => void>
  /** Stops the integration's host and resolves once it is gone and its storage is cleared. Resolves at once for an integration that has no host. */
  readonly endHost: (principal: Principal) => Promise<void>
  /** From now nothing starts the integration's host or the server of its tunnel, though its row is still listed: a call that waited for the host's end would start a new one in the cleared session. Counted with `allowStarts`. */
  readonly refuseStarts: (principal: Principal) => void
  /** The removal is over, whether the row is gone or the removal was refused: the integration, if it is still listed, may start again. */
  readonly allowStarts: (principal: Principal) => void
  /** Names the principal's partitions anew, so a reinstall finds none of what its code kept. Rejects when a partition could not be named anew; the others are named all the same. */
  readonly forgetKept: (principal: Principal) => Promise<void>
  /** Deletes the principal's `orivon.fs` folder, and no other: not the site that offers the integration, not another declaration of it. Rejects when the folder could not be deleted. */
  readonly forgetFiles: (principal: Principal) => Promise<void>
  /**
   * Forgets what the browser still has to tell the integration of the spaces it retired (`ForgetSender.released`), once the removal has deleted everything the integration held. A removal that is
   * refused, or that could not let go of what the integration kept or delete its folder, leaves it owed, so an integration installed again under the principal is told what it may still hold. Absent in a build with no sender.
   */
  readonly forgetOwed?: (principal: Principal) => void
  /**
   * Ends the id the integration's own calls were handed (`IntegrationCallContext.siteId`): every host that was handed it is owed it, so the page that kept something under it lets go of it. Runs once the row is
   * unlisted and the grants are gone, whether or not the files could be let go of, since no call is made as the integration any more. Absent in a build with no ids.
   */
  readonly forgetIds?: (principal: Principal) => void
  /**
   * Tells the packages' main sides that the removal ended `principal`, once the row is unlisted and the grants are gone, whether or not the files could be let go of: the records they kept under it go with it.
   * Never awaited, and nothing it does or throws reaches the removal. Absent for a Delete, which tells the packages the principals of the whole site itself, and in a private window.
   */
  readonly tellEnded?: (principal: Principal) => void
  /** The versions of a site the person kept the old one of: forgotten with the last integration of the site. Absent in a build that does not look for updates. */
  readonly updateKept?: Pick<UpdateKept, 'forget'>
  /** The sites whose release may not have been finished, tried again at the next start. Absent in a build that does not keep the list. */
  readonly owed?: ReleasesOwed
}

const refused = (reason: RemoveRefusal): RemoveResult => ({ ok: false, reason })

/** The words a report carries when what a removed integration's code kept could not be named anew. */
export const KEPT_REMAINS_NOTE = 'An integration was removed, but what its code kept could not be made unreachable'

/** The words a report carries when a removed integration's files folder could not be deleted, fixed because a report names no folder. */
export const FOLDER_REMAINS_NOTE = 'An integration was removed, but its files folder could not be deleted'

/**
 * The removal refused because a file of the registry cannot be used, with the words that say which and the ways out. `heldForRun` is for a row added in this
 * run that no file records (an address on this computer): its words also say when it goes.
 */
const listUnreadable = (integrations: Pick<IntegrationsService, 'blockedFiles' | 'noteBlocked'>, heldForRun = false): RemoveResult => {
  integrations.noteBlocked()
  const words = blockedWords(integrations.blockedFiles())
  return { ok: false, reason: 'list-unreadable', words: heldForRun ? `${HELD_FOR_RUN} ${words}` : words }
}

const REFUSALS: Readonly<Record<string, RemoveRefusal>> = { 'built-in': 'built-in', 'private-session': 'private-session', 'unknown-entry': 'unknown', 'list-unreadable': 'list-unreadable' }
const refusalOf = (reason: string): RemoveRefusal => REFUSALS[reason] ?? 'not-saved'

/**
 * Removes the integration `id` (`<origin>#<declarationId>`). Each step runs only when the ones before it held, and a refusal leaves what was removed to be removed again.
 * `known` is the libraries of the site a Delete was answered for (`releaseIfLast`).
 */
export async function removeIntegration (deps: RemoveDeps, id: string, known?: ReadonlySet<string>): Promise<RemoveResult> {
  if (deps.integrations.privateSession) return refused('private-session')
  // Before the host is ended and the code grants are forgotten: the rows and the record that would go with them cannot be written, so nothing moves. An id the registry does not hold may be one the file holds.
  const first = deps.integrations.entries().find((entry) => entry.id === id)
  if (deps.integrations.blockedFiles().length > 0) return listUnreadable(deps.integrations, first !== undefined && !first.builtIn && !isKept(first))
  if (first === undefined) return refused('unknown')
  if (first.builtIn) return refused('built-in')
  // A widget runs as its site, holds no grant and has no files of its own: its row is all there is to remove, and it may be the last
  // row of its site.
  if (first.widget !== undefined) {
    const gone = deps.integrations.uninstall(id)
    if (!gone.ok) return gone.reason === 'list-unreadable' ? listUnreadable(deps.integrations) : refused(refusalOf(gone.reason))
    return { ok: true, bundleReleased: first.origin !== undefined && await releaseIfLast(deps, first.origin, known) === 'released' }
  }
  const { principal, origin, declaration } = first
  if (principal === undefined || origin === undefined) return refused('unknown')
  // Before starts are refused: the Account's host must still be able to say which accounts it holds.
  const endServed = first.type === 'account' ? await deps.accountServed?.(id) : undefined
  deps.refuseStarts(principal)
  try {
    const result = await removeHosted(deps, id, principal, origin, declaration, known)
    if (result.ok) endServed?.()
    return result
  } finally {
    deps.allowStarts(principal)
  }
}

/** The steps of a removal that begin with the host's end, run with the integration's starts refused. */
async function removeHosted (deps: RemoveDeps, id: string, principal: Principal, origin: string, declaration: IntegrationEntry['declaration'], known: ReadonlySet<string> | undefined): Promise<RemoveResult> {
  try {
    await deps.endHost(principal)
  } catch (error) {
    console.warn(`[integrations] the host of ${principal} did not stop, so it is not removed: ${String(error)}`)
    return refused('host-running')
  }
  // Grants first: the ledger's, then the code grants, then what the wallet holds. If any cannot be forgotten, nothing else has moved, and a removed integration never leaves
  // a grant or a connection for a reinstall to inherit. A wallet that is not running, or cannot read its file, has the forget written down, which a start that can makes.
  let wallet: WalletForget
  try {
    await deps.broker.forgetOrigin(principal)
    deps.use.forgetPrincipal(principal)
    wallet = deps.forgetWallet(principal, true)
    if (wallet === 'not-running') throw new Error('the wallet is not running and the forget was not written down')
  } catch (error) {
    console.warn(`[integrations] what ${principal} holds in the broker or the wallet could not be removed, so it is not removed: ${String(error)}`)
    return refused('not-saved')
  }
  if (declaration?.type === 'standard') {
    // No grant on the code outlives its definition: a later module for the same code would take on the old rows' meaning. The row is
    // still listed while they go, so a disk that refuses leaves an integration that can be removed again.
    try {
      deps.use.forgetCodeEverywhere(declaration.code)
    } catch (error) {
      console.warn(`[integrations] the grants on ${declaration.code} could not be removed, so it is not removed: ${String(error)}`)
      return refused('not-saved')
    }
  }
  const removed = deps.integrations.uninstall(id)
  if (!removed.ok) return removed.reason === 'list-unreadable' ? listUnreadable(deps.integrations) : refused(refusalOf(removed.reason))
  if (declaration?.type === 'standard') deps.registry.uninstall(declaration.code, { official: false, host: origin })
  // Only now: the row is unlisted and the grants are gone, so nothing can start the host again while the partitions are named. A partition that
  // cannot be named anew does not stop the removal: the forget names the others anew before it rejects, and a
  // refusal would find nothing to retry. Nor does a folder that cannot be deleted, and each is tried whatever the other did. The result says
  // so, since nothing else will: a retry finds no principal that kept anything.
  let keptFilesRemain = false
  let folderRemains = false
  try {
    await deps.forgetKept(principal)
  } catch (error) {
    keptFilesRemain = true
    console.warn(`[integrations] what ${principal} kept may remain: ${String(error)}`)
    noteProblem({ area: 'integration', summary: KEPT_REMAINS_NOTE, code: 'integration-kept-remains', detail: principal })
  }
  try {
    await deps.forgetFiles(principal)
  } catch (error) {
    folderRemains = true
    console.warn(`[integrations] the files folder of ${principal} may remain: ${String(error)}`)
    // The report names the state and the error's code, never the folder's path, which a system error carries in its message.
    const code = (error as { readonly code?: unknown } | null)?.code
    noteProblem({ area: 'integration', summary: FOLDER_REMAINS_NOTE, code: 'integration-folder-remains', detail: `${principal}: ${typeof code === 'string' ? code : 'the folder could not be deleted'}` })
  }
  deps.forgetIds?.(principal)
  tellPackages(deps, principal)
  if (!keptFilesRemain && !folderRemains) deps.forgetOwed?.(principal)
  return { ok: true, bundleReleased: await releaseIfLast(deps, origin, known) === 'released', ...(keptFilesRemain ? { keptFilesRemain: true as const } : {}), ...(folderRemains ? { folderRemains: true as const } : {}), ...(wallet === 'owed' ? { walletOwed: true as const } : {}) }
}

/** The packages' main sides hear that `principal` ended; a door that throws changes nothing of the removal. */
function tellPackages (deps: Pick<RemoveDeps, 'tellEnded'>, principal: Principal): void {
  try {
    deps.tellEnded?.(principal)
  } catch {
    // The door never throws; whatever a package does with what it is told is not the removal's.
  }
}

/**
 * What `releaseIfLast` found: the site still has an integration here (`stays`), it holds nothing here any more (`released`, also when a library
 * added since a Delete was answered stays), what it left behind could not be removed and the site is on the list of releases owed, so a start
 * asks again (`stuck`), or it could not be removed and the site is not on that list, so no start asks again and only a release made later takes
 * what is left (`unfinished`).
 */
export type Release = 'stays' | 'released' | 'stuck' | 'unfinished'

/** The rows of `origin` a Delete accounts for: never a built-in, and never the row that remembers an app chosen for a kind of link, which no Delete lists. */
const rowsOf = (entries: readonly IntegrationEntry[], origin: string): IntegrationEntry[] => entries.filter((entry) => !entry.builtIn && entry.origin === origin && !isChoiceRow(entry))

/**
 * What a site leaves for `releaseIfLast` to look at: its library rows, or `stays` when it must be left alone: in a private window, while it
 * holds a row this build could not read (which may be its own integration, so it owes nothing yet), and while it has an integration.
 */
function leavings (deps: Pick<RemoveDeps, 'integrations' | 'owed'>, origin: string): IntegrationEntry[] | 'stays' {
  if (deps.integrations.privateSession || deps.integrations.holdsUnreadable(origin)) return 'stays'
  const left = rowsOf(deps.integrations.entries(), origin)
  if (left.some((entry) => entry.type !== 'library')) {
    deps.owed?.drop(origin)
    return 'stays'
  }
  return left
}

/**
 * The answer for a site that needs no turn: it keeps an integration (`stays`), or holds no row and no files here (`released`); undefined
 * when only a release can tell. Read without waiting, so a Delete of a site that holds nothing, or keeps an integration, never waits for
 * an install that is asking its question. A site that holds a library or the folder of its files waits its turn: an install of it in
 * progress may be about to use them. When the rows were not read whole, a site that seems to hold nothing is left as it is.
 */
export async function releaseWithoutTurn (deps: Pick<RemoveDeps, 'integrations' | 'owed'> & { readonly bundles: Pick<IntegrationBundles, 'holdsFiles'> }, origin: string): Promise<Release | undefined> {
  const left = leavings(deps, origin)
  if (left === 'stays') return 'stays'
  if (left.length > 0 || await deps.bundles.holdsFiles(origin)) return undefined
  if (!deps.integrations.loadedWholeFor(origin) || deps.integrations.blockedFiles().length > 0) return 'stays'
  deps.owed?.drop(origin)
  return 'released'
}

/**
 * Writes `origin` down as owed a release before an install pins files for it, unless it holds a row already or the list holds an entry for it,
 * one it keeps and cannot read included (an entry the install took back would be lost with it): the files are then the site's to keep, and a library added alone from a site must survive an install of that site that is cut short, so the worst that is left is a
 * folder. Nothing is written while the rows were not read whole, since a row that was not read may be the site's own. Says whether the site is
 * on the list because of it, so the install can take the entry back once its files are; an entry that could not be saved is none, and the
 * files are pinned all the same, since the worst a lost entry leaves is a folder.
 */
export function oweBeforePin (deps: Pick<RemoveDeps, 'integrations' | 'owed'>, origin: string): boolean {
  const owed = deps.owed
  if (owed === undefined || !deps.integrations.loadedWholeFor(origin) || rowsOf(deps.integrations.entries(), origin).length > 0 || owed.holds(origin)) return false
  return owed.add(origin)
}

/**
 * Takes what a library's principal holds (the ledger's grants, the code grants, its wallet records and the files folder) and then its row off the site; false when any
 * could not be taken. A library has no host, so nothing writes to its folder again, and the row stays until the folder is gone: a retry finds it.
 */
async function removeLibrary (deps: Pick<RemoveDeps, 'integrations' | 'use' | 'broker' | 'forgetWallet' | 'forgetFiles'>, entry: IntegrationEntry): Promise<boolean> {
  try {
    if (entry.principal !== undefined) {
      await deps.broker.forgetOrigin(entry.principal)
      deps.use.forgetPrincipal(entry.principal)
      // A library calls nothing, so the wallet holds nothing of it unless something wrote a record in its name: a wallet not running yet (the release owed at a start runs before it) is no reason to keep the row, and nothing is written down for it.
      deps.forgetWallet(entry.principal, false)
      await deps.forgetFiles(entry.principal)
    }
  } catch (error) {
    console.warn(`[integrations] what ${entry.id} holds could not be removed: ${String(error)}`)
    return false
  }
  return deps.integrations.uninstall(entry.id).ok
}

/**
 * Lets go of what a site keeps only while it has an integration here, once its last one is gone: its libraries, the files it ran from and
 * the version the person turned down. A widget counts as an integration; the row that remembers an app chosen for a kind of link does not.
 * Nothing is forgotten while something could not be removed, and the site is written down as owed a release until it has been made.
 * Safe to repeat.
 *
 * `known` is the libraries of the site a Delete was answered for. A library the site holds that is not among them was added since, by an
 * install that held the turn first: it is the person's, and it is left. The site is then taken off the list of releases owed before anything
 * is removed, and is not written down again, since a start would release every library the site holds. A drop that cannot be saved answers
 * `stuck` and leaves the site on the list, whether or not the rows were read whole; an install refuses while its site cannot come off it, so no
 * library added since is among what that start releases. When there is no list, or the site cannot be written down, or is not to be, a release
 * that is cut short answers `unfinished`.
 */
export async function releaseIfLast (deps: Pick<RemoveDeps, 'integrations' | 'bundles' | 'use' | 'broker' | 'forgetWallet' | 'forgetFiles' | 'updateKept' | 'owed'>, origin: string, known?: ReadonlySet<string>): Promise<Release> {
  const left = leavings(deps, origin)
  if (left === 'stays') return 'stays'
  const listed = known === undefined ? left : left.filter((entry) => known.has(entry.id))
  const addedSince = listed.length < left.length
  // Written down for a start to ask again, which is kept for a site that holds no library added since, and not promised when there is no list
  // or the write was not saved.
  const stuck = (): Release => addedSince || deps.owed === undefined || deps.owed.add(origin) === false ? 'unfinished' : 'stuck'
  // A site that holds a library added since is taken off the list before anything else is done, so that no start releases it; false when it cannot come off.
  const offTheList = (): boolean => !addedSince || deps.owed?.drop(origin) !== false
  if (!deps.integrations.loadedWholeFor(origin) || deps.integrations.blockedFiles().length > 0) {
    // A file the rows are written to cannot be used, or a row that was not read may be the site's own (the rows of every other site were read whole when each row left out was kept and names a
    // site), so nothing is removed. A site that seems to hold libraries or files is owed the release, which a start that reads its rows whole
    // makes, and the answer says it was not made: the Delete must not tell that the libraries went.
    if (left.length === 0 && !await deps.bundles.holdsFiles(origin)) return 'stays'
    return offTheList() ? stuck() : 'stuck'
  }
  // Written down before anything is removed: a release that is cut short is then found again at the next start. Written again with each answer
  // of `stuck`, since the first write may not have been saved.
  if (!offTheList()) return 'stuck'
  if (!addedSince) deps.owed?.add(origin)
  // The files first: a site whose library rows stay is found again by them, and one whose files stay is found by its pin, whichever step could not be made.
  try {
    await deps.bundles.release(origin)
  } catch (error) {
    console.warn(`[integrations] the files of ${origin} could not be removed: ${String(error)}`)
    return stuck()
  }
  // A library entry is not listed for removal on its own, so it goes with the last integration of its site.
  for (const entry of listed) {
    if (!await removeLibrary(deps, entry)) return stuck()
  }
  // The site has nothing left here, so nothing remembers which version of it was turned down.
  deps.updateKept?.forget(origin)
  deps.owed?.drop(origin)
  return 'released'
}
