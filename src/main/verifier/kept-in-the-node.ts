// What Delete and the removal of a profile's storage forget of what a site's code kept in a store: the partitions it kept in are named anew, so what is cached under the old names can no longer be
// read. What a node's page announces, names and pins under the site's id and the retired spaces is the page's to let go of when the browser tells it of them (`onForget`). Each forget throws when a
// partition could not be named anew, and a Delete's also when an integration that held data under a stamp was not reached. No Electron: what the host can do comes in.

import type { Profile } from '../route/site-partition.js'
import { createCodeFilesForgetter, createForgetsPayer, createOriginProfileForgetter } from './code-files-forget.js'
import type { ForgetOptions } from './code-files-forget.js'
import type { CodePartitions } from './code-partitions.js'

export interface KeptInTheNodeDeps {
  readonly partitions: () => CodePartitions
  /** Whether an integration that held data under one of the stamps just retired was not reached, so it lets go of it at its next start (`RetiredSpaces.asleep`). */
  readonly asleep?: (stamps: readonly string[]) => boolean
}

export function createKeptInTheNode (deps: KeptInTheNodeDeps): {
  /** The principals of the site at `origin` whose files Delete forgets: the site's own, and each integration of it that kept something or read content by address. */
  readonly principalsKeepingFor: (origin: string) => string[]
  /** Every partition of a principal; with `keepId` the id of the site is not ended (a Delete on which the person unticked the id box). */
  readonly forgetCodeFiles: (principal: string, options?: ForgetOptions) => Promise<void>
  /** `forgetCodeFiles` for a Delete, which also rejects, once every partition is named anew, when an integration that held data under a stamp was not reached and lets go of it at its next start: the person is told. */
  readonly forgetCodeFilesForDelete: (principal: string, options?: ForgetOptions) => Promise<void>
  /** One profile of a site. */
  readonly forgetKeptFilesInProfile: (origin: string, profile: Profile) => Promise<void>
  /**
   * Calls `then` once the forgets a Delete owed while code storage was stopped are made: at once when none is owed, else
   * after they are, the first time the host listens in this run. Call it at each start of the host, in place of letting requests through, so that none races the first keep of a site:
   * a later start finds the forgets made, and a site's keep after them is its own. Never rejects.
   */
  readonly afterOwed: (then: () => void) => void
  /** How many times any partition of `principal` has been retired. What the person said yes to belongs to the folder as it was before a Delete, so it is kept with this number. */
  readonly retirementsOf: (principal: string) => number
} {
  const forgetting = { partitions: deps.partitions }
  const payer = createForgetsPayer({ ...forgetting, log: (line) => { console.error(`[verifier] ${line}`) } })
  let paying: Promise<void> | undefined
  return {
    principalsKeepingFor: (origin) => deps.partitions().principalsOf(origin),
    forgetCodeFiles: createCodeFilesForgetter(forgetting),
    forgetCodeFilesForDelete: createCodeFilesForgetter({ ...forgetting, ...(deps.asleep === undefined ? {} : { asleep: deps.asleep }) }),
    forgetKeptFilesInProfile: createOriginProfileForgetter(forgetting),
    afterOwed: (then) => {
      if (paying === undefined && !payer.owes()) {
        then()
        return
      }
      paying ??= payer.pay()
      paying.then(then).catch((error: unknown) => { console.error('[verifier] after the forgets owed:', error) }) // orivon:floating-ok -- caught above
    },
    retirementsOf: (principal) => deps.partitions().retirementsOf(principal)
  }
}
