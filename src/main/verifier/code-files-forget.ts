// What Delete and the removal of a profile's storage let go of in the IPFS node for a principal whose code kept something there (`CodePartitions` says which
// principals did): the pins in every partition the principal can keep in, and then the partitions named anew. A forget that could not name a partition because
// code storage is stopped as a whole is written down (`CodePartitions.owed`) and made at the host's next start, by `createForgetsPayer`; one that reached a partition whose
// generation this build cannot read says so and owes nothing, since no later start can name that partition.

import { parsePrincipal } from '../../broker/policy/principal.js'
import type { HostReplies } from '../../protocols/verifier-host/protocol.js'
import type { Profile } from '../route/site-partition.js'
import { EVERY_PARTITION } from './code-partitions.js'
import type { CodePartitions } from './code-partitions.js'
import type { HeldByOthers, OthersHolding } from './copy-holders.js'

/** The most a round of the node's list is waited for, and each let-go of a pin. Both stay on this computer. */
const CALL_DEADLINE_MS = 30_000
/** One list holds at most 1000 pins, so this many rounds let go of far more than a store can hold. */
const MAX_ROUNDS = 20

export interface CodeFilesDeps {
  readonly partitions: () => CodePartitions
  /** Both calls name the principal's partition in `profile` (undefined: the shared one) at the generation it holds now; the pins kept in one profile are listed under that profile's name and no other. */
  readonly pins: (principal: string, profile: Profile | undefined, deadlineMs: number, beforeSettled?: boolean) => Promise<HostReplies['ipfs-pins']>
  readonly unpin: (principal: string, profile: Profile | undefined, cid: string, deadlineMs: number, beforeSettled?: boolean) => Promise<HostReplies['ipfs-pin']>
  /** Has the verifier host delete the Swarm chunk rows a retirement queued: now when it listens, at its next start otherwise. Never rejects, since the queue keeps what could not be sent. */
  readonly deliverChunks?: () => Promise<void>
  /**
   * Asks the person's pinning service to let go of the folders just listed, except those `others` says another caller still keeps or announces: undefined when it has,
   * or when there is none; else why it may still hold a copy. Never rejects.
   */
  readonly release?: (cids: readonly string[], others: HeldByOthers) => Promise<string | undefined>
  /** Which folders a caller other than the one letting go still keeps or announces; without it nothing can be told, and no copy at the service is let go of. */
  readonly othersHolding?: OthersHolding
  /** Stops the node announcing what the principal announces in the partition of `profile`, before its pins are let go of: undefined when nothing needed withdrawing or all was, else why something may remain. */
  readonly withdraw?: (principal: string, profile: Profile | undefined) => Promise<Remains | undefined>
}

export interface CodeFilesForgetDeps extends CodeFilesDeps {
  /** The partitions to forget in, every one the browser names when left out. */
  readonly profiles?: readonly (Profile | undefined)[]
}

/** Why some pins or announces may remain in a partition, and whether the node answered that it is unavailable, which ends a walk of the partitions. */
export interface Remains { readonly reason: string, readonly unavailable: boolean }

/**
 * Withdraws what the principal announces in the partition of `profile`, then lets go of every pin of the principal there: an announce left under a pin
 * that is gone would be dropped by the node's own sweep, but a Delete that can ask makes the site stop being announced at once. Undefined when nothing
 * remains, else why something may. A node that cannot be asked ends the walk without trying the pins, which it could not answer either.
 */
async function letGoOfPins (principal: string, profile: Profile | undefined, leaving: readonly (Profile | undefined)[], deps: CodeFilesDeps): Promise<Remains | undefined> {
  const withdrawn = await deps.withdraw?.(principal, profile)
  if (withdrawn?.unavailable === true) return withdrawn
  return await letGoOfListedPins(principal, profile, leaving, deps) ?? withdrawn
}

/**
 * Lets go of every pin of the principal in the partition of `profile`, listing again until the node lists none, and of the copy the pinning service holds of each
 * folder listed that no other caller keeps or announces (`leaving` are the principal's partitions going together: they are not other callers); undefined when
 * nothing may remain, else why some may.
 */
async function letGoOfListedPins (principal: string, profile: Profile | undefined, leaving: readonly (Profile | undefined)[], deps: CodeFilesDeps): Promise<Remains | undefined> {
  let service: string | undefined
  const remaining = (node: Remains | undefined): Remains | undefined => service === undefined ? node : { reason: node === undefined ? service : `${node.reason}; ${service}`, unavailable: node?.unavailable ?? false }
  for (let round = 0; round < MAX_ROUNDS; round++) {
    const listed = await deps.pins(principal, profile, CALL_DEADLINE_MS)
    // The host refuses only a partition name it would never keep in (a principal near the longest it admits, at a high generation): nothing is held there.
    if (!listed.ok) return remaining(listed.failure === 'refused' ? undefined : { reason: listed.reason, unavailable: listed.failure === 'unavailable' })
    if (listed.pins.length === 0) return remaining(undefined)
    service ??= await deps.release?.(listed.pins.map((pin) => pin.cid), async (cids) => await deps.othersHolding?.({ principal, partitions: leaving }, cids))
    let letGo = 0
    for (const { cid } of listed.pins) {
      const reply = await deps.unpin(principal, profile, cid, CALL_DEADLINE_MS)
      if (reply.ok) letGo++
      else if (reply.failure !== 'not-found') return remaining({ reason: reply.reason, unavailable: reply.failure === 'unavailable' })
    }
    // A list that names pins the node says it does not hold cannot be emptied by asking again.
    if (letGo === 0) return remaining(undefined)
  }
  return remaining({ reason: 'the node still listed pins after every round', unavailable: false })
}

/**
 * The forget of one principal's files in the node, for Delete and for the removal of one integration: it lets go of the pins
 * the principal's code made in every partition it can keep in (only when it asked the node to keep something: the node is not
 * started for any other), then names every one of those partitions anew whatever happened, so blocks left behind as cache can
 * no longer be read in any profile. Unpinning comes first: a pin left under the old name can never be listed again. A partition
 * the node cannot be asked about, or let go in, because the node is down ends the walk, since the node is the same for all
 * of them; any other failure is kept and the walk goes on to the next partition. Throws, with the first reason, when the node
 * could not be asked or did not let go of a pin. The Swarm chunks the verifier host kept go with the partitions: those of every
 * partition retired, and the page's own for a site (`deliverChunks`).
 */
export function createCodeFilesForgetter (deps: CodeFilesForgetDeps): (principal: string) => Promise<void> {
  const profiles = deps.profiles ?? EVERY_PARTITION
  return async (principal) => {
    const partitions = deps.partitions()
    let remains: string | undefined
    try {
      if (partitions.hasKept(principal)) {
        for (const profile of profiles) {
          let left: Remains | undefined
          try {
            left = await letGoOfPins(principal, profile, profiles, deps)
          } catch (error) {
            remains ??= error instanceof Error ? error.message : String(error)
            break
          }
          if (left === undefined) continue
          remains ??= left.reason
          if (left.unavailable) break
        }
      }
    } finally {
      // The shared partition last: it is the one that forgets the principal kept anything. A partition that cannot be named anew (its generation is one this build cannot read) does not stop the others from being.
      const unnamed: unknown[] = []
      for (const profile of [...profiles].sort((a, b) => Number(a === undefined) - Number(b === undefined))) {
        try {
          partitions.retire(principal, profile)
        } catch (error) {
          unnamed.push(error)
        }
      }
      // The page of a site mounts in the partition named by its origin, which a retirement does not rename.
      try {
        if (parsePrincipal(principal)?.kind === 'site') partitions.forgetChunksOf(principal)
      } catch (error) {
        unnamed.push(error)
      }
      // A forget that could not name a partition because the whole store is stopped is written down to be made at a start that can, since nothing is made unreachable until then.
      if (unnamed.length > 0 && partitions.stopped() && !partitions.owed().add(principal)) console.error('[code-partitions] a forget the node is owed could not be written down')
      if (unnamed.length > 0) throw unnamed[0]
    }
    await deps.deliverChunks?.()
    if (remains !== undefined) throw new Error(`the IPFS node may still hold files this site kept: ${remains}`)
  }
}

/**
 * The forget of what one principal kept inside one profile, for the removal of a website's separate storage there: it lets go of
 * the pins in that profile's partition, then names that partition anew, whatever happened, and no other: the pins it kept in the
 * other profiles and outside any stay listed under their own names. The principal stays recorded as having kept something, so a
 * Delete that follows still finds what could not be let go of in the others. Throws when the node could not be asked or did not
 * let go of a pin.
 */
export function createProfileFilesForgetter (deps: CodeFilesDeps): (principal: string, profile: Profile) => Promise<void> {
  return async (principal, profile) => {
    const partitions = deps.partitions()
    const kept = partitions.hasKept(principal)
    if (!kept && !partitions.hasRead(principal)) return
    let remains: Remains | undefined
    try {
      if (kept) remains = await letGoOfPins(principal, profile, [profile], deps)
    } finally {
      partitions.retire(principal, profile)
    }
    await deps.deliverChunks?.()
    if (remains !== undefined) throw new Error(`the IPFS node may still hold files this site kept in its separate storage: ${remains.reason}`)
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
  /** Makes the forgets owed, once the host answers before any request is let through (`beforeSettled`); never rejects. After `stop` aborts, no forget is begun and the one under way does not leave the list. */
  readonly pay: (stop?: AbortSignal) => Promise<void>
}

/**
 * Pays the forgets Delete owed while code storage was stopped (`CodePartitions.owed`), once at a start that can name partitions again: every principal of each owed site that
 * kept something, the site's integrations included, is forgotten as a Delete forgets it, and the site leaves the list. While the store is stopped nothing is made and the list stays.
 * A forget that ended otherwise (the node did not let go of a pin) has named the partitions anew, which is all a second try could do, so the site leaves the list too. The list is read
 * afresh after each wait, since the clear of cached data replaces it; a site it removed is not forgotten, and the file is not written again.
 */
export function createForgetsPayer (deps: CodeFilesForgetDeps & { readonly log?: (line: string) => void }): ForgetsPayer {
  const forget = createCodeFilesForgetter({
    ...deps,
    pins: async (principal, profile, deadlineMs) => await deps.pins(principal, profile, deadlineMs, true),
    unpin: async (principal, profile, cid, deadlineMs) => await deps.unpin(principal, profile, cid, deadlineMs, true)
  })
  const owed = () => deps.partitions().owed()
  return {
    owes: () => !deps.partitions().stopped() && owed().list().length > 0,
    pay: async (stop) => {
      try {
        if (deps.partitions().stopped()) return
        for (const entry of owed().list()) {
          if (!owed().list().includes(entry)) continue
          for (const principal of deps.partitions().principalsOf(entry)) {
            if (stop?.aborted === true) return
            try {
              await forget(principal)
            } catch (error) {
              deps.log?.(`the IPFS node may still hold files a deleted site kept: ${error instanceof Error ? error.message : String(error)}`)
            }
          }
          if (stop?.aborted === true) return
          owed().drop(entry)
        }
      } catch (error) {
        deps.log?.(`the forgets owed to the IPFS node could not be made: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
  }
}
