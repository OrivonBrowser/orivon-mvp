// What Delete and the removal of a profile's storage forget of what a site's code kept: the pins in the IPFS node, and the Swarm chunk
// rows the verifier host holds. Each forget throws when something may remain. No Electron: what the host can do comes in.

import type { HostReplies } from '../../protocols/verifier-host/protocol.js'
import type { Profile } from '../route/site-partition.js'
import { createCodeFilesForgetter, createForgetsPayer, createOriginProfileForgetter } from './code-files-forget.js'
import type { ForgetsPayer } from './code-files-forget.js'
import type { CodePartitions } from './code-partitions.js'
import { createChunkDelivery } from './swarm-chunk-forgets.js'

/** How long the forgets owed hold the requests back: no longer than a request waits for the host to listen (`LISTEN_WAIT_MS` of `verifier-subsystem.ts`). What is not made by then stays owed. */
export const OWED_PAY_MS = 10_000

/** Makes the forgets owed for at most `OWED_PAY_MS`, and says when it gave up. Never rejects. */
async function payWithin (payer: ForgetsPayer): Promise<void> {
  const stop = new AbortController()
  const timer = setTimeout(() => { stop.abort() }, OWED_PAY_MS)
  const gaveUp = new Promise<void>((resolve) => { stop.signal.addEventListener('abort', () => { resolve() }) })
  await Promise.race([payer.pay(stop.signal), gaveUp])
  clearTimeout(timer)
  if (stop.signal.aborted) console.error(`[verifier] the forgets owed to the IPFS node were not all made in ${String(OWED_PAY_MS / 1000)} s: gave up so that requests go through; what is left stays owed and is made at the next start`)
}

export interface KeptInTheNodeDeps {
  readonly partitions: () => CodePartitions
  /** Whether the verifier host listens now. */
  readonly listening: () => boolean
  /** `beforeSettled` asks the host without waiting for it to be let through: the forgets owed are made before any request is. */
  readonly pins: (principal: string, profile: Profile | undefined, deadlineMs: number, beforeSettled?: boolean) => Promise<HostReplies['ipfs-pins']>
  readonly unpin: (principal: string, profile: Profile | undefined, cid: string, deadlineMs: number, beforeSettled?: boolean) => Promise<HostReplies['ipfs-pin']>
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
  /**
   * Calls `then`, and sends the host the chunk rows a retirement queued, once the forgets a Delete owed while code storage was stopped are made: at once when none is owed, else
   * after they are, the first time the host listens in this run. Call it at each start of the host, in place of letting requests through, so that none races the first keep of a site:
   * a later start finds the forgets made, and a site's keep after them is its own. Never rejects.
   */
  readonly afterOwed: (then: () => void) => void
} {
  const deliverChunks = createChunkDelivery({ partitions: deps.partitions, listening: deps.listening, send: deps.send, log: (line) => { console.error(`[verifier] ${line}`) } })
  const forgetting = { partitions: deps.partitions, pins: deps.pins, unpin: deps.unpin, deliverChunks }
  const payer = createForgetsPayer({ ...forgetting, log: (line) => { console.error(`[verifier] ${line}`) } })
  let paying: Promise<void> | undefined
  return {
    principalsKeepingFor: (origin) => deps.partitions().principalsOf(origin),
    forgetCodeFiles: createCodeFilesForgetter(forgetting),
    forgetKeptFilesInProfile: createOriginProfileForgetter(forgetting),
    deliverChunks,
    afterOwed: (then) => {
      const release = (): void => {
        then()
        void deliverChunks() // orivon:floating-ok -- `createChunkDelivery` catches everything its sends can throw and logs it
      }
      if (paying === undefined && !payer.owes()) {
        release()
        return
      }
      paying ??= payWithin(payer)
      paying.then(release).catch((error: unknown) => { console.error('[verifier] after the forgets owed:', error) }) // orivon:floating-ok -- caught above
    }
  }
}
