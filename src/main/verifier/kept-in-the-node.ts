// What Delete and the removal of a profile's storage forget of what a site's code kept: the announces and pins in the IPFS node, the Swarm chunk
// rows the verifier host holds, and the lasting addresses (IPNS keys) the node keeps. Each forget throws when something may remain. No Electron: what the host can do comes in.

import type { IpfsForgetOp } from '../../protocols/verifier-host/keep-protocol.js'
import type { HostReplies } from '../../protocols/verifier-host/protocol.js'
import type { Profile } from '../route/site-partition.js'
import { createCodeFilesForgetter, createForgetsPayer, createOriginProfileForgetter } from './code-files-forget.js'
import type { CodeFilesDeps, ForgetsPayer } from './code-files-forget.js'
import { EVERY_PARTITION } from './code-partitions.js'
import type { CodePartitions } from './code-partitions.js'
import { createCopyHolders } from './copy-holders.js'
import type { HeldByOthers } from './copy-holders.js'
import type { ForgetStats } from './forgotten-stats.js'
import { createKeyForget } from './key-forget.js'
import type { KeyForget } from './key-forget.js'
import type { KeyedPrincipals } from './keyed-principals.js'
import { createChunkDelivery } from './swarm-chunk-forgets.js'
import { createWithdrawal } from './withdraw-announces.js'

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
  /** Asks the person's pinning service to let go of the folders a site published; see `CodeFilesDeps.release`. */
  readonly release?: CodeFilesDeps['release']
  /** The profile the site at `origin` runs in for the page in the web contents `webContentsId`, as a request for its code would name it. */
  readonly profileOf: (origin: string, webContentsId?: number) => Profile | undefined
  /** Whether the tab's tunnel choice covers the page at `origin` but cannot carry it: a request for its code is refused then, and so is a question about what else keeps its folders. */
  readonly barredOf: (origin: string, webContentsId?: number) => boolean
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
  /**
   * Calls `then`, and sends the host the chunk rows a retirement queued, once the forgets a Delete owed while code storage was stopped are made: at once when none is owed, else
   * after they are, the first time the host listens in this run. Call it at each start of the host, in place of letting requests through, so that none races the first keep of a site:
   * a later start finds the forgets made, and a site's keep after them is its own. Never rejects.
   */
  readonly afterOwed: (then: () => void) => void
  /** How many times any partition of `principal` has been retired. What the person said yes to belongs to the folder as it was before a Delete, so it is kept with this number. */
  readonly retirementsOf: (principal: string) => number
  /**
   * For a caller that stopped announcing a folder, in the partition its call ran in: which of the folders it is asked about another caller still keeps or announces.
   * Fixed when the call is made, so the partition is the one the call had. A caller whose partition cannot be named cannot tell, which spares every folder.
   */
  readonly keptByOthersOf: (who: { readonly caller: string, readonly origin: string | undefined, readonly sender: number | undefined }) => HeldByOthers
  /** The lasting addresses a site and its integrations made. They are not partitions: no retirement renames them, so they have a forget of their own. */
  readonly keys: KeyForget
} {
  deps.stats.watchKeyed(() => deps.keyed().reading())
  const deliverChunks = createChunkDelivery({ partitions: deps.partitions, listening: deps.listening, send: deps.send, log: (line) => { console.error(`[verifier] ${line}`) } })
  const withdraw = createWithdrawal({ partitions: deps.partitions, announcing: deps.announcing, publish: deps.publish, stats: deps.stats, changed: deps.changed })
  const othersHolding = createCopyHolders({ partitions: deps.partitions, profiles: EVERY_PARTITION, pins: deps.pins, publish: deps.publish, announcing: deps.announcing })
  const forgetting = { partitions: deps.partitions, pins: deps.pins, unpin: deps.unpin, deliverChunks, withdraw, othersHolding, ...(deps.release !== undefined && { release: deps.release }) }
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
    },
    retirementsOf: (principal) => deps.partitions().retirementsOf(principal),
    keptByOthersOf: ({ caller, origin, sender }) => {
      const cannotTell: HeldByOthers = async () => undefined
      if (origin === undefined) return async (cids) => await othersHolding({ principal: caller, partitions: [undefined] }, cids)
      try {
        if (deps.barredOf(origin, sender)) return cannotTell
        const profile = deps.profileOf(origin, sender)
        return async (cids) => await othersHolding({ principal: caller, partitions: [profile] }, cids)
      } catch {
        return cannotTell
      }
    },
    keys: createKeyForget({ keyed: deps.keyed, publish: deps.publish, stats: deps.stats, ready: deps.nodeReady, changed: deps.changed })
  }
}
