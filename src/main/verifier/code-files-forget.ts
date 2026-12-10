// What Delete and the removal of a profile's storage forget of what a principal's code kept in a store: the partitions the principal can keep in are named anew (`CodePartitions.retire`), so
// what a store cached under an old name can no longer be asked for, and the browser tells every integration the stamps of the spaces retired. What an integration holds in a retired space (a node's
// pins, what it announces and names there) is its own to let go of (`onForget`). A forget that could not name a partition because code storage is stopped as a whole is written down
// (`CodePartitions.owed`) and made at the host's next start, by `createForgetsPayer`; one that reached a partition whose generation this build cannot read says so and owes nothing, since no later
// start can name that partition.

import type { Profile } from '../route/site-partition.js'
import { EVERY_PARTITION, originOfKeeper } from './code-partitions.js'
import type { CodePartitions } from './code-partitions.js'

export interface CodeFilesDeps {
  readonly partitions: () => CodePartitions
}

export interface CodeFilesForgetDeps extends CodeFilesDeps {
  /** The partitions to forget in, every one the browser names when left out. */
  readonly profiles?: readonly (Profile | undefined)[]
}

/** What a forget of a principal's files may be told: `keepId` keeps the id of the site (`CodePartitions.retire`), which a Delete on which the person unticked that box asks for; every other forget ends it. */
export interface ForgetOptions {
  readonly keepId?: boolean
}

/**
 * The forget of one principal's files, for Delete and for the removal of one integration: it names every partition the principal can keep in anew, whatever the principal kept, so blocks
 * left behind as cache can no longer be read in any profile. The shared partition is named last: it is the one that forgets the principal kept anything. A partition that cannot be named anew
 * (its generation is one this build cannot read) does not stop the others from being. Throws, with the first reason, when a partition could not be named anew.
 */
export function createCodeFilesForgetter (deps: CodeFilesForgetDeps): (principal: string, options?: ForgetOptions) => Promise<void> {
  const profiles = deps.profiles ?? EVERY_PARTITION
  return async (principal, options = {}) => {
    const partitions = deps.partitions()
    const unnamed: unknown[] = []
    for (const profile of [...profiles].sort((a, b) => Number(a === undefined) - Number(b === undefined))) {
      try {
        partitions.retire(principal, profile, options)
      } catch (error) {
        unnamed.push(error)
      }
    }
    // A forget that could not name a partition because the whole store is stopped is written down to be made at a start that can, since nothing is made unreachable until then.
    if (unnamed.length > 0 && partitions.stopped() && !partitions.owed().add(principal)) console.error('[code-partitions] a forget that is owed could not be written down')
    if (unnamed.length > 0) throw unnamed[0]
  }
}

/**
 * The forget of what one principal kept inside one profile, for the removal of a website's separate storage there: that partition is named anew, and whatever a site's own principal did: a
 * site that only read through an integration holds that integration's data under the stamp of its partition, and no record is written when a stamp is handed (a site would make the browser
 * rewrite its file for each principal it made), so the stamp is retired and each integration handed it is told. No other partition is: what was kept in the other profiles and outside any
 * stays under its own name. The principal stays recorded as having kept something, so a Delete that follows still names the others. Throws when the partition could not be named anew.
 */
export function createProfileFilesForgetter (deps: CodeFilesDeps): (principal: string, profile: Profile) => Promise<void> {
  return async (principal, profile) => {
    const partitions = deps.partitions()
    // A site's own principal is retired whatever it kept or read: its page loads are handed a stamp of its partition without being recorded (`verifierMountSpace`). An integration's pair is recorded before it is handed one (`noteRead`), so one that kept and read nothing has no stamp out and is not renamed.
    if (!partitions.hasKept(principal) && originOfKeeper(principal) !== principal && !partitions.hasRead(principal)) return
    partitions.retire(principal, profile)
  }
}

/** The forget of one profile for the site at `origin`: `createProfileFilesForgetter` for the site's own principal and each integration of it that kept something. Every principal is tried; the first failure is thrown. */
export function createOriginProfileForgetter (deps: CodeFilesDeps): (origin: string, profile: Profile) => Promise<void> {
  const forgetPrincipal = createProfileFilesForgetter(deps)
  return async (origin, profile) => {
    const failures: unknown[] = []
    for (const principal of deps.partitions().principalsOf(origin)) {
      try {
        await forgetPrincipal(principal, profile)
      } catch (error) {
        failures.push(error)
      }
    }
    if (failures.length > 0) throw failures[0]
  }
}

export interface ForgetsPayer {
  /** Whether a forget is owed that can be made now: the store can name partitions again. */
  readonly owes: () => boolean
  /** Makes the forgets owed, before any request is let through; never rejects. */
  readonly pay: () => Promise<void>
}

/**
 * Pays the forgets Delete owed while code storage was stopped (`CodePartitions.owed`), once at a start that can name partitions again: every principal of each owed site that
 * kept something, the site's integrations included, is forgotten as a Delete forgets it, and the site leaves the list. While the store is stopped nothing is made and the list stays.
 * A forget that ended otherwise (a partition this build cannot name) has named the others anew, which is all a second try could do, so the site leaves the list too. The list is read
 * afresh after each principal, since the clear of cached data replaces it; a site it removed is not forgotten, and the file is not written again.
 */
export function createForgetsPayer (deps: CodeFilesForgetDeps & { readonly log?: (line: string) => void }): ForgetsPayer {
  const forget = createCodeFilesForgetter(deps)
  const owed = () => deps.partitions().owed()
  return {
    owes: () => !deps.partitions().stopped() && owed().list().length > 0,
    pay: async () => {
      try {
        if (deps.partitions().stopped()) return
        for (const entry of owed().list()) {
          if (!owed().list().includes(entry)) continue
          for (const principal of deps.partitions().principalsOf(entry)) {
            try {
              await forget(principal)
            } catch (error) {
              deps.log?.(`a forget a deleted site owed could not be made: ${error instanceof Error ? error.message : String(error)}`)
            }
          }
          owed().drop(entry)
        }
      } catch (error) {
        deps.log?.(`the forgets owed could not be made: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
  }
}
