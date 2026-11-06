// What Delete and the removal of a profile's storage forget of what a site's code kept: the pins in the IPFS node, and the Swarm chunk
// rows the verifier host holds. Each forget throws when something may remain. No Electron: what the host can do comes in.

import type { HostReplies } from '../../protocols/verifier-host/protocol.js'
import type { Profile } from '../route/site-partition.js'
import { createCodeFilesForgetter, createForgetsPayer, createOriginProfileForgetter } from './code-files-forget.js'
import type { CodePartitions } from './code-partitions.js'
import { createChunkDelivery } from './swarm-chunk-forgets.js'

export interface KeptInTheNodeDeps {
  readonly partitions: () => CodePartitions
  /** Whether the verifier host listens now. */
  readonly listening: () => boolean
  readonly pins: (principal: string, profile: Profile | undefined, deadlineMs: number) => Promise<HostReplies['ipfs-pins']>
  readonly unpin: (principal: string, profile: Profile | undefined, cid: string, deadlineMs: number) => Promise<HostReplies['ipfs-pin']>
  readonly send: (sites: readonly string[], deadlineMs: number) => Promise<unknown>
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
  /** Makes the forgets a Delete owed while code storage was stopped, once the host listens; call it at each start of the host too. Never rejects. */
  readonly payOwed: () => Promise<void>
} {
  const deliverChunks = createChunkDelivery({ partitions: deps.partitions, listening: deps.listening, send: deps.send, log: (line) => { console.error(`[verifier] ${line}`) } })
  const forgetting = { partitions: deps.partitions, pins: deps.pins, unpin: deps.unpin, deliverChunks }
  return {
    principalsKeepingFor: (origin) => deps.partitions().principalsOf(origin),
    forgetCodeFiles: createCodeFilesForgetter(forgetting),
    forgetKeptFilesInProfile: createOriginProfileForgetter(forgetting),
    deliverChunks,
    payOwed: createForgetsPayer({ ...forgetting, log: (line) => { console.error(`[verifier] ${line}`) } })
  }
}
