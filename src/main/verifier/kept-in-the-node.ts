// What Delete and the removal of a profile's storage forget of what a site's code kept: the announces and pins in the IPFS node, the Swarm chunk
// rows the verifier host holds, and the lasting addresses (IPNS keys) the node keeps. Each forget throws when something may remain. No Electron: what the host can do comes in.

import type { IpfsForgetOp } from '../../protocols/verifier-host/keep-protocol.js'
import type { HostReplies } from '../../protocols/verifier-host/protocol.js'
import type { Profile } from '../route/site-partition.js'
import { createCodeFilesForgetter, createOriginProfileForgetter } from './code-partitions.js'
import type { CodePartitions } from './code-partitions.js'
import type { ForgetStats } from './forgotten-stats.js'
import { createKeyForget } from './key-forget.js'
import type { KeyForget } from './key-forget.js'
import type { KeyedPrincipals } from './keyed-principals.js'
import { createChunkDelivery } from './swarm-chunk-forgets.js'
import { createWithdrawal } from './withdraw-announces.js'

export interface KeptInTheNodeDeps {
  readonly partitions: () => CodePartitions
  /** Whether the verifier host listens now. */
  readonly listening: () => boolean
  readonly pins: (principal: string, profile: Profile | undefined, deadlineMs: number) => Promise<HostReplies['ipfs-pins']>
  readonly unpin: (principal: string, profile: Profile | undefined, cid: string, deadlineMs: number) => Promise<HostReplies['ipfs-pin']>
  readonly send: (sites: readonly string[], deadlineMs: number) => Promise<unknown>
  /** Asks the person's pinning service to let go of the folders a site published; see `CodeFilesDeps.release`. */
  readonly release?: (cids: readonly string[]) => Promise<string | undefined>
  /** What main asks the node of a principal's announces and keys. */
  readonly publish: (principal: string, profile: Profile | undefined, publish: IpfsForgetOp, deadlineMs: number) => Promise<HostReplies['ipfs-publish']>
  /** Whether the node announces now: the person keeps sites announced and has set a relay. */
  readonly announcing: () => boolean
  /** Whether the IPFS node runs now; a question about it is never allowed to start it. */
  readonly nodeReady: () => boolean
  readonly keyed: () => KeyedPrincipals
  readonly stats: ForgetStats
  /** Told after announces or keys were removed. */
  readonly changed: () => void
}

export function createKeptInTheNode (deps: KeptInTheNodeDeps): {
  /** The principals of the site at `origin` whose files Delete forgets: the site's own, and each integration of it that asked the node to keep something or read Swarm content. */
  readonly principalsKeepingFor: (origin: string) => string[]
  /** Every partition of a principal. */
  readonly forgetCodeFiles: (principal: string) => Promise<void>
  /** One profile of a site. */
  readonly forgetKeptFilesInProfile: (origin: string, profile: Profile) => Promise<void>
  /** Sends the host the Swarm chunk rows a retirement queued, while it listens; call it at each start of the host too. Never rejects. */
  readonly deliverChunks: () => Promise<void>
  /** How many times any partition of `principal` has been retired. What the person said yes to belongs to the folder as it was before a Delete, so it is kept with this number. */
  readonly retirementsOf: (principal: string) => number
  /** The lasting addresses a site and its integrations made. They are not partitions: no retirement renames them, so they have a forget of their own. */
  readonly keys: KeyForget
} {
  deps.stats.watchKeyed(() => deps.keyed().reading())
  const deliverChunks = createChunkDelivery({ partitions: deps.partitions, listening: deps.listening, send: deps.send, log: (line) => { console.error(`[verifier] ${line}`) } })
  const withdraw = createWithdrawal({ partitions: deps.partitions, announcing: deps.announcing, publish: deps.publish, stats: deps.stats, changed: deps.changed })
  const forgetting = { partitions: deps.partitions, pins: deps.pins, unpin: deps.unpin, deliverChunks, withdraw, ...(deps.release !== undefined && { release: deps.release }) }
  return {
    principalsKeepingFor: (origin) => deps.partitions().principalsOf(origin),
    forgetCodeFiles: createCodeFilesForgetter(forgetting),
    forgetKeptFilesInProfile: createOriginProfileForgetter(forgetting),
    deliverChunks,
    retirementsOf: (principal) => deps.partitions().retirementsOf(principal),
    keys: createKeyForget({ keyed: deps.keyed, publish: deps.publish, stats: deps.stats, ready: deps.nodeReady, changed: deps.changed })
  }
}
