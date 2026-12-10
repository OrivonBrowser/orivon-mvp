// Whether a folder a caller is letting go of is still kept by another caller. One content id is one copy at the person's pinning service, however
// many sites published the folder, so a copy may be let go of only when no other caller relies on it: the pins of each partition of each principal that
// asked the node to keep something. A folder a site announces is one it keeps in its own partition (the node's page announces only a folder the caller keeps and
// unpins none it still announces), so the pins hold every announced root as well. The asking caller's own partitions are not "another": a site that is deleted whole is not another caller of
// itself, but one that loses the storage of one profile still has the rest. A partition that cannot be asked, or a record of a keeper that cannot be read, leaves
// the answer unknown, which spares every folder. Durable: no Electron.

import type { HostReplies } from '../../protocols/verifier-host/protocol.js'
import type { Profile } from '../route/site-partition.js'
import type { CodePartitions } from './code-partitions.js'

/** How long one partition is given to answer: the node is up and a Delete is waiting. */
const ASK_MS = 10_000
/** The most time the whole walk takes before it gives up and says it cannot tell. */
const BUDGET_MS = 60_000

/** Who lets go: a principal and the partitions of it that are going (undefined: the shared one). */
export interface Leaving {
  readonly principal: string
  readonly partitions: readonly (Profile | undefined)[]
}

export interface CopyHoldersDeps {
  readonly partitions: () => Pick<CodePartitions, 'keepers'>
  /** Every partition a principal can keep in: undefined for the shared one, then each profile. */
  readonly profiles: ReadonlyArray<Profile | undefined>
  readonly pins: (principal: string, profile: Profile | undefined, deadlineMs: number) => Promise<HostReplies['ipfs-pins']>
  readonly now?: () => number
}

/** Which of `cids` some caller other than `leaving` still keeps; undefined when that could not be told, which leaves every folder where it is. */
export type OthersHolding = (leaving: Leaving, cids: readonly string[]) => Promise<ReadonlySet<string> | undefined>

/** `OthersHolding` for one caller that is leaving, as the pinning service is handed it: it asks only about the folders it is about to let go of. */
export type HeldByOthers = (cids: readonly string[]) => Promise<ReadonlySet<string> | undefined>

export function createCopyHolders (deps: CopyHoldersDeps): OthersHolding {
  const now = deps.now ?? Date.now
  return async (leaving, cids) => {
    const open = new Set(cids)
    const held = new Set<string>()
    const started = now()
    try {
      const keepers = deps.partitions().keepers()
      if (keepers === undefined) return undefined
      for (const principal of keepers) {
        for (const profile of deps.profiles) {
          if (open.size === 0) return held
          if (principal === leaving.principal && leaving.partitions.includes(profile)) continue
          if (now() - started > BUDGET_MS) return undefined
          const pins = await deps.pins(principal, profile, ASK_MS)
          // The host refuses only a partition name it would never keep in: nothing is held there.
          if (!pins.ok && pins.failure !== 'refused') return undefined
          if (pins.ok) for (const { cid } of pins.pins) if (open.delete(cid)) held.add(cid)
        }
      }
    } catch {
      return undefined
    }
    return held
  }
}
