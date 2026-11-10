// What the announcer does with the person's pinning service: ask it to keep a folder once the node has announced it, ask it to let one go when the page
// stops announcing it, and read what it holds of the folders a page lists. None of it can fail the call it rides on: the announce has already happened, and a
// service that cannot be asked is a state the page reads, not an error. Durable: the service comes in.

import type { PinReading, PinningService } from '../pinning/pinning-service.js'
import type { ReleaseOutcome } from '../pinning/pinning-stats.js'

/** Who stopped announcing a folder: the caller, the origin its partition follows and the tab it ran in. */
export interface Withdrawer {
  readonly caller: string
  readonly origin: string | undefined
  readonly sender: number | undefined
}

export interface PinningSide extends Pick<PinningService, 'name' | 'keep' | 'states'> {
  /** Asks the service to let go of `cid` after `who` stopped announcing it, unless another caller still keeps or announces it. */
  readonly release: (cid: string, who: Withdrawer, signal?: AbortSignal) => Promise<ReleaseOutcome>
}

export const UNREADABLE_WORDS = 'the pinning service could not be read'

/**
 * Asks the service to keep `cid`, when the service set now is the one the sheet named (`asked`, its host): the person's yes was for that service and no other.
 * `origins` are the addresses the node says the folder can be fetched from, when it says.
 */
export async function keepAfterAnnounce (pinning: PinningSide | undefined, asked: string | undefined, cid: string, origins: readonly string[], signal: AbortSignal | undefined): Promise<void> {
  if (pinning === undefined || asked === undefined) return
  try {
    if (await pinning.name() !== asked) return
    await pinning.keep(cid, origins, signal)
  } catch (error) {
    console.error('[ipfs-announce] asking the pinning service to keep a folder failed:', error)
  }
}

/** Asks the service to let `cid` go, after `who` stopped announcing it; the service keeps the copy while another caller still keeps or announces the folder. */
export async function releaseAfterWithdraw (pinning: PinningSide | undefined, cid: string, who: Withdrawer, signal: AbortSignal | undefined): Promise<void> {
  if (pinning === undefined) return
  try {
    await pinning.release(cid, who, signal)
  } catch (error) {
    console.error('[ipfs-announce] asking the pinning service to let a folder go failed:', error)
  }
}

/** What the service holds of each of `cids`: `none` with no service, and `unknown`, in words, when it could not be read. */
export async function pinsOf (pinning: PinningSide | undefined, cids: readonly string[], signal: AbortSignal | undefined): Promise<ReadonlyMap<string, PinReading>> {
  if (cids.length === 0) return new Map()
  if (pinning === undefined) return new Map(cids.map((cid): [string, PinReading] => [cid, { state: 'none' }]))
  try {
    const read = await pinning.states(cids, signal)
    return new Map(cids.map((cid): [string, PinReading] => [cid, read.get(cid) ?? { state: 'unknown' }]))
  } catch (error) {
    console.error('[ipfs-announce] reading what the pinning service holds failed:', error)
    return new Map(cids.map((cid): [string, PinReading] => [cid, { state: 'unknown', reason: UNREADABLE_WORDS }]))
  }
}
