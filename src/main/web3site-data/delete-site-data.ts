// Deleting a site's data as an ordered list of named steps, behind a list of refusals checked before any step. See README.md.
// A step that fails is logged and the others still run: a half-deleted site must not be left half-served.
// The steps that need a session or the IPFS node are built here from the dependencies they take, so they run under plain vitest.
import { ForgetOwed } from '../integrations/choices-owed.js'
import type { Release } from '../integrations/remove-integration.js'
import type { CopySession } from '../site-storage/site-storage-runner.js'

export interface DeleteStep {
  /** What a person is told when this step failed, in words that follow "could not delete everything:". */
  readonly name: string
  readonly run: (origin: string) => Promise<void> | void
  /**
   * Set on a step whose failure is told as a whole sentence instead of its name, without "Try again": what stayed and what happens about it, because
   * a second Delete cannot make it good (the IPFS pins of a principal already retired) or Orivon asks again by itself (the release owed at the next start).
   * A second Delete of a site that is still listed runs every step again all the same. A step that fails with a `Told` says its own sentence instead.
   */
  readonly later?: string
}

/** The failure of a step that tells the person its own sentence, in place of the one the step names (`DeleteStep.later`). */
export class Told extends Error {
  constructor (readonly sentence: string) {
    super(sentence)
  }
}

/** The step names that stand for what the IPFS node kept, in the site's own code and in the integrations it added. */
const FILES_KEPT = 'files kept through IPFS'
const FOLDERS_KEPT = 'files folders of the integrations removed'
const FOLDERS_KEPT_LATER = 'The files folder of an integration this Delete removed could not be deleted, and deleting again does not retry it. It stays in this profile on this computer.'
const FILES_KEPT_LATER = 'Orivon\'s IPFS node did not let go of files the site or an integration it added kept, and deleting again does not retry them. Clearing Cached files under Privacy removes them, along with everything else the node keeps for other sites and integrations.'

/** What a Delete asks of the set-aside of the records of a site this version cannot read: it went, or it did not, and why. */
export type SetAsideDone = { readonly ok: true, readonly leftover?: string } | { readonly ok: false, readonly reason: string, readonly detail?: string }

/**
 * The step that sets aside the records this version cannot read that are kept for the site, when the person left them ticked on the Delete question: the
 * file that holds them is copied first, and what they held is taken back as a removal does, so the steps after it treat those integrations as any the
 * site brought. First of the Delete: every step after reads what the records hold. A site that holds none by then, or a private window, has nothing to set aside.
 */
export function keptRecordsStep (chosen: boolean, setAside: (origin: string) => Promise<SetAsideDone>): DeleteStep {
  return {
    name: 'the records this version of Orivon cannot read, set aside',
    run: async (origin) => {
      if (!chosen) return
      const done = await setAside(origin)
      if (!done.ok && done.reason === 'half-set-aside') throw new Told(HALF_SET_ASIDE_DELETE_WORDS)
      if (!done.ok && done.reason === 'list-unreadable') throw new Told(`Nothing was set aside of the records this version of Orivon cannot read. ${done.detail ?? ''}`.trim())
      if (!done.ok && done.reason !== 'unknown-entry' && done.reason !== 'private-session') throw new Error(`the records were not set aside (${done.reason}${done.detail === undefined ? '' : `: ${done.detail}`})`)
      if (done.ok && done.leftover !== undefined) throw new Error(`the records were set aside, but not everything they held was forgotten: ${done.leftover}`)
    }
  }
}

/** What a Delete says when the rows this version cannot read were set aside and the records were not: the rows have their copy, the records are as they were. */
export const HALF_SET_ASIDE_DELETE_WORDS = 'Orivon set aside the rows of installed.json that this version cannot read, and kept a copy of the file, but could not set aside the records of grants.json, so they stay as they were. Integrations, Health sets them aside.'

/** The step that forgets where the person chose the site loads from; `forget` is the store's own. */
export function loadChoicesStep (forget: (origin: string) => void): DeleteStep {
  return { name: 'choice of where it loads from', run: forget }
}

/** The step that forgets the broad grants the person let the site keep when it loads from a server; `forget` is the store's own. A step apart from the choice, so a failure of either is named. */
export function confirmedGrantsStep (forget: (origin: string) => void): DeleteStep {
  return { name: 'permissions confirmed for loading from its server', run: forget }
}

/**
 * The step that forgets how the site came to be connected to the wallet (the record, and a code the person switched off) and the address choices
 * kept for it and for the integrations it brought. `forget` is the wallet's own and throws when the choices could not be kept, so the step is named.
 * After the grants: nothing of the site can be connected again by what it held. When the permissions step failed (`grantsStayed` names the origin), the choices are kept with the grants and the step is named.
 */
export function walletConnectionsStep (forget: (origin: string) => void, grantsStayed?: Set<string>): DeleteStep {
  return {
    name: 'wallet connections and address choices',
    run: (origin) => {
      // A choice forgotten while its grant stays would hand a site that chose an address of its own the main one.
      if (grantsStayed?.delete(origin) === true) throw new Error('the site\'s grants stayed')
      forget(origin)
    }
  }
}

/**
 * The step that forgets the wallet connections and address choices of the integrations that were removed, which `walletConnectionsStep` spared while they
 * were installed. After their removal; `forget` is the wallet's own and throws when the choices could not be kept, so the step is named.
 */
export function removedConnectionsStep (forget: (origin: string) => void): DeleteStep {
  return { name: 'wallet connections of the integrations removed', run: forget }
}

/**
 * The step that forgets what the site's own integrations may use of an Account: every "Account (specific)" grant of an `integration:<origin>#<id>` principal whose
 * origin is the site, remembered or given for this time. The permissions step never touches an integration's principal, so this is the one that does. After the
 * wallet connections, since it keeps a store apart from the code grants; `forget` is the store's own and throws when the removal could not be kept.
 */
export function accountSpecificGrantsStep (forget: (origin: string) => void): DeleteStep {
  return {
    name: 'what its own integrations may use of your account',
    run: (origin) => {
      try {
        forget(origin)
      } catch (error) {
        // Written down for the first start that can use the file: said so in its own words, and not offered again.
        if (error instanceof ForgetOwed) throw new Told(ACCOUNT_SPECIFIC_OWED_DELETE_WORDS)
        throw error
      }
    }
  }
}

/** What a Delete says when the file that keeps the Account (specific) grants could not be used but the forget was written down: it is not done yet. */
export const ACCOUNT_SPECIFIC_OWED_DELETE_WORDS = 'Orivon could not change the file that keeps what the integrations of this site may use of your account, so those permissions are not taken back yet. Taking them back is written down, and is made from the file at the first start that can read it; a version of Orivon that reads the file before then still finds them.'

/** The step that takes the site's permissions back; `forget` is the broker's. An origin it failed for is put in `failed`, which `walletConnectionsStep` reads. */
export function permissionsStep (forget: (origin: string) => Promise<void> | void, failed: Set<string>): DeleteStep {
  return {
    name: 'permissions',
    run: async (origin) => {
      try {
        await forget(origin)
        failed.delete(origin)
      } catch (error) {
        failed.add(origin)
        throw error
      }
    }
  }
}

/**
 * The step that forgets the integrations the site was let run for itself: the choice, its host (stopped, its exit awaited and its session cleared, so what it
 * stored is gone) and the code grants it held. `forget` is the service's own. Runs before the site's storage and after its grants.
 */
export function onTheFlyStep (forget: (origin: string) => Promise<void> | void): DeleteStep {
  return { name: 'integrations it ran for itself', run: forget }
}

/**
 * What the person ticked on the Delete question, item by item: the ids of the installed integrations and of the extensions that go with the site, and
 * the ids of the libraries the question named as going with the last integration that goes. Every other item the site added stays in the browser,
 * a library added after the question was shown included.
 */
export interface DeleteChoice {
  readonly integrations: readonly string[]
  readonly extensions: readonly string[]
  readonly libraries: readonly string[]
  /** Whether the records of the site this version of Orivon cannot read are set aside with it, which the question ticks unless the person unticks it. */
  readonly keptRecords: boolean
  /** Whether the keys of the Swarm feeds the site publishes under go with it. Absent is no: without the key the address cannot be updated again. */
  readonly feedKeys?: boolean
  /**
   * Whether the Delete keeps the site's id (`IntegrationCallContext.siteId`): the person unticked the box that ends it. Absent is no, and the Delete ends the id as it always did, so what every integration kept for
   * the site under it is let go of; kept, no integration is told to, and the site added again is handed the id it had.
   */
  readonly keepId?: boolean
}

/** Nothing ticked: the Delete of a site takes none of what it added to the browser, and leaves the records this version cannot read. It still ends the site's id, which only an unticked box keeps. */
export const KEEP_ALL: DeleteChoice = { integrations: [], extensions: [], libraries: [], keptRecords: false }

/**
 * What the removal of one integration answers: it went, with a note when the IPFS node did not let go of what it kept (`keptFilesRemain`), when its files folder could
 * not be deleted (`folderRemains`), or when the wallet could not read its connections file and wrote their forget down (`walletOwed`); or it stayed, and why.
 */
export type IntegrationRemoval = { readonly ok: true, readonly keptFilesRemain?: boolean, readonly folderRemains?: boolean, readonly walletOwed?: boolean } | { readonly ok: false, readonly reason: string, readonly words?: string }

/** The reason of a removal that a file of the registry that cannot be used refused: a second Delete refuses it again until Orivon starts with a usable file. */
const LIST_UNREADABLE = 'list-unreadable'

/**
 * The step that forgets the calls the site, and the integrations it offers, made to the person's AI models: the record names the site that asked. `forget` is the
 * models' own and takes the site's origin. Runs after the site's integrations are removed, since the record names them too.
 */
export function modelCallsStep (forget: (origin: string) => void): DeleteStep {
  return { name: 'record of calls to your AI models', run: forget }
}

export interface ProvidedIntegrationsDeps {
  /** The integrations the origin added to the browser, each by the id the removal takes and the principal it runs as (a widget has none). */
  readonly providedBy: (origin: string) => ReadonlyArray<{ readonly id: string, readonly principal?: string }>
  /** The ids the person ticked to remove; an id the origin did not add is ignored, and every other integration stays. */
  readonly chosen: readonly string[]
  /** `removeIntegration`, through the one queue installs share; a refusal comes back as a reason. */
  readonly remove: (id: string) => Promise<IntegrationRemoval>
  /** Told of each integration that went, with its principal, so the steps after this one can forget what the plan spared while it was installed. */
  readonly removed?: (origin: string, gone: { readonly id: string, readonly principal?: string }, result: Extract<IntegrationRemoval, { ok: true }>) => void
}

/**
 * The step that takes away the integrations of the site that the person ticked: each goes through the removal an
 * install is taken back by (its host, its code grants, its record and rows, the standard it defined, what its code kept in the IPFS node,
 * and with the last one the files it ran from), so it leaves nothing of its own running or granted. The others stay installed and keep what they hold under their own principal.
 * Every ticked integration is tried even when one is refused, and the step fails when any was, so the person is told. Runs after the site's
 * own grants and choices and before its storage, so no integration is left running over data that is gone.
 */
export function integrationsStep (deps: ProvidedIntegrationsDeps): DeleteStep {
  return {
    name: 'integrations',
    run: async (origin) => {
      const provided = deps.providedBy(origin)
      const going = provided.filter(({ id }) => deps.chosen.includes(id))
      const failures: string[] = []
      const unusable: string[] = []
      for (const each of going) {
        try {
          const removed = await deps.remove(each.id)
          if (removed.ok) deps.removed?.(origin, each, removed)
          else if (removed.reason === LIST_UNREADABLE && removed.words !== undefined) unusable.push(removed.words)
          else failures.push(`${each.id} (${removed.reason})`)
        } catch (error) {
          failures.push(`${each.id} (${String(error)})`)
        }
      }
      // Told in its own words, not as a part to try again: no second Delete can remove them in this run.
      if (failures.length === 0 && unusable.length > 0) throw new Told(`Orivon could not remove the integrations you chose, so they are still installed. ${unusable[0] ?? ''}`)
      if (failures.length + unusable.length > 0) throw new Error(`could not remove ${[...failures, ...unusable.map(() => LIST_UNREADABLE)].join(', ')}`)
    }
  }
}

/** What the sites that `releasedStep` could not clean are told: Orivon asks again when it starts. */
const RELEASE_LATER = 'Orivon could not remove the libraries and files the integrations of the site left behind, and tries again the next time it starts.'

/**
 * What they are told when the site was not written down for a start to ask again, or must not be. The Delete asks only once no integration of the
 * site stays, and a library row is shown nowhere, so what is left is taken only by another Delete of the site, which is possible while the site is still listed.
 */
const RELEASE_UNFINISHED = 'Orivon could not remove all the libraries and files the integrations of the site left behind, and does not try again when it starts. Deleting the site again tries once more, but only while the site is still listed in Settings > Web3sites.'

/**
 * The step that lets go of what the site kept only while it had an integration here (its libraries, the files it ran from, the version the person
 * kept the old one of) once none is left. After the removals, so it also sweeps a site that added nothing but a library, which no removal of an
 * integration would. A site that still has one, or holds nothing here, is left alone. `release` answers `stuck` or `unfinished`, or rejects, when something stayed.
 */
export function releasedStep (release: (origin: string) => Promise<Release>): DeleteStep {
  return {
    name: 'libraries and files its integrations left',
    later: RELEASE_LATER,
    run: async (origin) => {
      const released = await release(origin)
      if (released === 'stuck') throw new Error('what the integrations of the site left behind could not be removed')
      if (released === 'unfinished') throw new Told(RELEASE_UNFINISHED)
    }
  }
}

/**
 * The step that tells the person when the IPFS node did not let go of what a removed integration kept. The removal of an integration forgets its
 * files itself and only warns when the node refuses, and a removed integration is no longer listed as keeping anything, so this is the one place the
 * Delete can say so. `remain` holds the origins whose removal reported it.
 */
export function removedFilesStep (remain: Set<string>): DeleteStep {
  return {
    name: FILES_KEPT,
    later: FILES_KEPT_LATER,
    run: (origin) => {
      if (remain.delete(origin)) throw new Error('the IPFS node did not let go of what a removed integration kept')
    }
  }
}

/**
 * The step that tells the person when the files folder of a removed integration could not be deleted. The removal deletes the folder itself and says so in its
 * result when it cannot, and a removed integration no longer lists anything, so this is the one place the Delete can say so. `remain` holds the origins whose removal reported it.
 */
export function removedFoldersStep (remain: Set<string>): DeleteStep {
  return {
    name: FOLDERS_KEPT,
    later: FOLDERS_KEPT_LATER,
    run: (origin) => {
      if (remain.delete(origin)) throw new Error('the files folder of a removed integration could not be deleted')
    }
  }
}

/**
 * The step that gives back what the permissions step took from an integration that stays installed and holds its standing under the site's
 * origin: the dashboard in use reads the list of what is installed by a grant that is the site's. `restore` does nothing when the dashboard in use is
 * another, or was taken away by this Delete.
 */
export function keptDashboardStep (restore: (origin: string) => void): DeleteStep {
  return { name: 'the list its dashboard reads', run: restore }
}

/** The step that notes, before the permissions step, whether the site held the list its dashboard reads, so `keptDashboardStep` gives back only what it held. */
export function dashboardHeldStep (note: (origin: string) => void): DeleteStep {
  return { name: 'what its dashboard held', run: note }
}

export interface CarriedExtensionsDeps {
  /** The extensions installed from the origin's declarations, by their id in the browser and the name a person knows them by. */
  readonly carriedBy: (origin: string) => ReadonlyArray<{ readonly id: string, readonly name: string }>
  /** The ids the person ticked to remove; an id the origin did not carry is ignored, and every other extension stays. */
  readonly chosen: readonly string[]
  /** The removal the Extensions view uses; rejects when the extension stays. */
  readonly remove: (id: string) => Promise<void>
}

/**
 * The step that takes away the extensions the site carried that the person ticked, each through the removal its own page uses.
 * Every ticked extension is tried even when one is refused, and the step fails when any was, so the person is told.
 */
export function extensionsStep (deps: CarriedExtensionsDeps): DeleteStep {
  return {
    name: 'extensions',
    run: async (origin) => {
      const failures: string[] = []
      for (const { id, name } of deps.carriedBy(origin).filter((each) => deps.chosen.includes(each.id))) {
        try {
          await deps.remove(id)
        } catch (error) {
          failures.push(`${name} (${String(error)})`)
        }
      }
      if (failures.length > 0) throw new Error(`could not remove ${failures.join(', ')}`)
    }
  }
}

/**
 * Everything a session keeps for an origin except its cookies. Electron removes cookies filtered by origin for the whole
 * registrable domain, which would sign the person out of every sibling site, so they are removed by exact host instead.
 */
export const DATA_WITHOUT_COOKIES: NonNullable<Parameters<CopySession['clearData']>[0]['dataTypes']> = ['backgroundFetch', 'cache', 'downloads', 'fileSystems', 'indexedDB', 'localStorage', 'serviceWorkers', 'webSQL']

export interface BrowserStorageDeps {
  /** The session that holds only this site, cleared whole; undefined when it has none, because asking for one would make an empty one. */
  readonly ownSession: (origin: string) => Promise<{ readonly clearData: () => Promise<void> } | undefined> | { readonly clearData: () => Promise<void> } | undefined
  /** The sessions many sites share that may hold this one: the default session and each tunnel profile's. */
  readonly sharedSessions: (origin: string) => readonly CopySession[]
  /** Removes the cookies of exactly the origin's host from a session. */
  readonly removeCookies: (session: CopySession, origin: string) => Promise<void>
  /** Called once the storage is gone. */
  readonly cleared: (origin: string) => void
}

/** The step that clears a site's browser storage: its own session whole, and in each shared session its data and its host's cookies, no other site's. */
export function browserStorageStep (deps: BrowserStorageDeps): DeleteStep {
  return {
    name: 'browser storage',
    run: async (origin) => {
      const own = await deps.ownSession(origin)
      if (own !== undefined) await own.clearData()
      for (const shared of deps.sharedSessions(origin)) {
        await shared.clearData({ origins: [origin], dataTypes: [...DATA_WITHOUT_COOKIES] })
        await deps.removeCookies(shared, origin)
      }
      deps.cleared(origin)
    }
  }
}

export interface KeptFilesDeps {
  /** The principals that run for the origin: the site's own, and each integration of it that asked the node to keep something. */
  readonly principalsOf: (origin: string) => readonly string[]
  /** Lets go of what one principal's code kept in the IPFS node and makes what the node cached for it unreachable; throws when something may remain. */
  readonly forget: (principal: string) => Promise<void>
}

/**
 * The step that forgets what a site's code asked Orivon's IPFS node to keep, so its next visit finds nothing of the last. It
 * runs after the site's grants are gone: no new call of the site can start; one already sent stays in the partition it named. Every principal is tried even
 * when one fails, and the first failure is the step's.
 */
export function keptFilesStep (deps: KeptFilesDeps): DeleteStep {
  return {
    name: FILES_KEPT,
    later: FILES_KEPT_LATER,
    run: async (origin) => {
      const failures: unknown[] = []
      for (const principal of deps.principalsOf(origin)) {
        try {
          await deps.forget(principal)
        } catch (error) {
          failures.push(error)
        }
      }
      if (failures.length > 0) throw failures[0]
    }
  }
}

export interface FeedKeysDeps {
  /** The principals of the origin that may hold a feed key: the site's own, and each integration of it. */
  readonly principalsOf: (origin: string) => readonly string[]
  /** Removes every feed key of one principal; throws when one could not be removed. */
  readonly drop: (principal: string) => Promise<unknown>
  /** Whether the person ticked the keys on the Delete question, which says that the addresses stop being updated. */
  readonly chosen: boolean
}

/**
 * The step that removes the keys of the Swarm feeds a site publishes under, only when the question that said the addresses stop being updated was ticked.
 * A key is the only way to update a feed: once it is gone nobody can, the site or anyone else, so a Delete that was not told to keeps every one. Every principal is
 * tried even when one fails, and the first failure is the step's.
 */
export function feedKeysStep (deps: FeedKeysDeps): DeleteStep {
  return {
    name: 'Swarm feed keys',
    run: async (origin) => {
      if (!deps.chosen) return
      const failures: unknown[] = []
      for (const principal of deps.principalsOf(origin)) {
        try {
          await deps.drop(principal)
        } catch (error) {
          failures.push(error)
        }
      }
      if (failures.length > 0) throw failures[0]
    }
  }
}

/** The reason to keep a site's data, in words a person reads after "Orivon did not delete anything:", or null to let the delete go on. */
export type DeleteRefusal = (origin: string) => Promise<string | null> | string | null

export interface DeletePlan {
  readonly refusals: readonly DeleteRefusal[]
  readonly steps: readonly DeleteStep[]
}

/** `failed` names the steps the page offers a second Delete for; `later` is what a person is told, as sentences, of the steps it is not offered for (see `DeleteStep.later`). */
export type DeleteReport =
  | { readonly ok: true, readonly failed: readonly [] }
  | { readonly ok: false, readonly failed: readonly string[], readonly later?: readonly string[], readonly refused?: string }

/** Runs the plan on `origin`: the first refusal stops everything, else every step runs in order. */
export async function deleteSiteData (plan: DeletePlan, origin: string): Promise<DeleteReport> {
  for (const refusal of plan.refusals) {
    const reason = await refusal(origin)
    if (reason !== null) return { ok: false, failed: [], refused: reason }
  }
  const failed: string[] = []
  const later: string[] = []
  for (const step of plan.steps) {
    try {
      await step.run(origin)
    } catch (error) {
      const told = error instanceof Told ? error.sentence : step.later
      if (told === undefined) failed.push(step.name)
      else later.push(told)
      console.error(`[web3site-data] could not delete a site's ${step.name}:`, error)
    }
  }
  if (failed.length === 0 && later.length === 0) return { ok: true, failed: [] }
  return { ok: false, failed, ...(later.length === 0 ? {} : { later: [...new Set(later)] }) }
}
