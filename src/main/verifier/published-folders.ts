// The folders a site has announced from this computer, read for Settings from the node as it runs now. Asking never starts the node: while it is not running
// the answer is that the folders cannot be listed. Durable: the node's requests come in.

import type { IpfsForgetOp } from '../../protocols/verifier-host/keep-protocol.js'
import type { HostReplies } from '../../protocols/verifier-host/protocol.js'
import type { Profile } from '../route/site-partition.js'

/** How long one request to the node may take: the node is up, and a panel is waiting. */
const ASK_MS = 5000
/** The most folders listed for a site. */
const MAX_FOLDERS = 64

export type Announced = 'pending' | 'yes'

export interface PublishedFoldersDeps {
  /** The principals of an origin that keep files in the node. */
  readonly principalsOf: (origin: string) => readonly string[]
  /** The partitions a site's files may be kept in: undefined for the shared one, then each profile. */
  readonly profiles: ReadonlyArray<Profile | undefined>
  readonly pins: (principal: string, profile: Profile | undefined, deadlineMs: number) => Promise<HostReplies['ipfs-pins']>
  readonly publish: (principal: string, profile: Profile | undefined, publish: IpfsForgetOp, deadlineMs: number) => Promise<HostReplies['ipfs-publish']>
  /** Whether the IPFS node runs now. */
  readonly nodeReady: () => boolean
}

/** The folders `origin` keeps and announces, in any partition; undefined while the node is not running or cannot say. */
export function createPublishedFolders (deps: PublishedFoldersDeps): (origin: string) => Promise<ReadonlyArray<{ readonly cid: string, readonly announced: Announced }> | undefined> {
  return async (origin) => {
    if (!deps.nodeReady()) return undefined
    const found = new Map<string, Announced>()
    let answered = false
    for (const principal of deps.principalsOf(origin)) {
      for (const profile of deps.profiles) {
        try {
          const [pins, provided] = await Promise.all([deps.pins(principal, profile, ASK_MS), deps.publish(principal, profile, { op: 'provided' }, ASK_MS)])
          if (!pins.ok || !provided.ok || provided.published.op !== 'provided') continue
          answered = true
          const kept = new Set(pins.pins.map((pin) => pin.cid))
          for (const item of provided.published.provided) {
            if (!kept.has(item.cid)) continue
            const now: Announced = item.announced === null ? 'pending' : 'yes'
            if (found.get(item.cid) !== 'yes') found.set(item.cid, now)
          }
        } catch {
          // A partition that cannot be asked is left out; the panel says less rather than failing.
        }
      }
    }
    return answered ? [...found].slice(0, MAX_FOLDERS).map(([cid, announced]) => ({ cid, announced })) : undefined
  }
}
