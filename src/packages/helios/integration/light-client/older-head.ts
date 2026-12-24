// The newest block when only a fallback beacon server answers, and its `finality_update` is renewed only as finality
// advances, every 6.4 minutes: Helios refuses a head more than 60 s old, so its clock is held at the moment that update
// was signed (`clock.ts`), for as long as the block is young enough and the fallback keeps answering. Everything Helios
// believes is still signed by the sync committee: what this gives up is only how recent it has to be. Ethereum mainnet's
// alone: no other chain's list names a fallback.

import { CHAIN_PARAMS } from '../chain-params.js'
import type { LightClientNetwork } from '../chain-params.js'
import { correctedNow, heliosClockHeld, heliosClockWanted, holdHeliosClock, leaveHeliosClock } from './clock.js'

/** How old a finality update may be before it counts as old: a few slots, inside the 60 s past which Helios refuses its own head. */
export const FINALITY_FRESH_MS = 48_000

/**
 * The oldest block a fallback's answer is accepted for. Finality advances every 6.4 minutes, so one missed epoch is 12.8:
 * this covers it, and no more, since it is also how long somebody who controls the fallback can hold a name back.
 */
export const MAX_HEAD_AGE_MS = 15 * 60_000

/** How long one old answer holds the clock: several polls, so a fallback that stops answering is not followed to the limit. */
const HOLD_LEASE_MS = 90_000

/** How far past this computer's corrected clock an update may claim to have been signed: a slot and the clocks' disagreement. */
const AHEAD_SLACK_MS = 30_000

export interface FinalityTimes {
  /** When its signature slot began, and the slot of the block it attests, both in ms since the epoch. */
  readonly signedAt: number
  readonly attestedAt: number
}

const slotStart = (slot: unknown, network: LightClientNetwork): number | undefined => {
  const number = Number(slot)
  const { genesisSeconds, secondsPerSlot } = CHAIN_PARAMS[network]
  return Number.isSafeInteger(number) && number > 0 ? (genesisSeconds + number * secondsPerSlot) * 1000 : undefined
}

/** The times of a finality update of `network`; `undefined` for any other answer. */
export function finalityTimes (text: string, network: LightClientNetwork = 'mainnet'): FinalityTimes | undefined {
  try {
    const { data } = JSON.parse(text) as { data?: { signature_slot?: unknown, finality_branch?: unknown, attested_header?: { beacon?: { slot?: unknown } } } }
    if (data?.finality_branch === undefined) return undefined
    const signedAt = slotStart(data.signature_slot, network)
    const attestedAt = slotStart(data.attested_header?.beacon?.slot, network)
    return signedAt === undefined || attestedAt === undefined ? undefined : { signedAt, attestedAt }
  } catch {
    return undefined
  }
}

export class OlderHead {
  /** The newest update any server gave: what Helios holds as its head is never newer. */
  private newest: FinalityTimes | undefined
  private refused: number | undefined
  /** Counts the times the clock was let go: an answer still waiting for the time is dropped when it moved on. */
  private turn = 0
  private stopped = false

  /** `knowTheTime`: makes sure the servers have said what the time is, so an age is not judged by a wrong clock. */
  constructor (private readonly knowTheTime: () => Promise<boolean>) {}

  /** The age, in minutes, of the block last refused for being past the limit; `undefined` while none is. */
  get refusedMinutes (): number | undefined {
    return this.refused
  }

  /** Lets the clock go: a new start of the light client. */
  release (): void {
    this.turn++
    this.refused = undefined
    holdHeliosClock(undefined, this)
  }

  /** The light client runs no more: nothing of it is held, and an answer still on its way holds nothing. */
  stop (): void {
    this.release()
    this.stopped = true
    leaveHeliosClock(this)
  }

  /** Hears the answer about to be handed to Helios, and whether the first beacon server answered that request. */
  async served (text: string, firstAnswered: boolean): Promise<void> {
    const times = finalityTimes(text)
    if (times === undefined || this.stopped) return
    this.note(times)
    // While the first server answers, however old, or a young block is given, Helios's own rule judges it.
    if (firstAnswered || this.fresh(times)) { this.follow(); return }
    const turn = this.turn
    const known = await this.knowTheTime()
    if (turn !== this.turn) return
    if (!known) { this.release(); return }
    this.note(times)
    const newest = this.newest
    if (newest === undefined || this.fresh(times)) { this.release(); return }
    const now = correctedNow()
    if (now - newest.attestedAt > MAX_HEAD_AGE_MS) {
      this.release()
      this.refused = Math.round((now - newest.attestedAt) / 60_000)
      return
    }
    this.refused = undefined
    holdHeliosClock({ at: newest.signedAt, until: Math.min(now + HOLD_LEASE_MS, newest.attestedAt + MAX_HEAD_AGE_MS) }, this)
  }

  /** Lets the clock go, and keeps another light client's hold off the answer being handed over. */
  private follow (): void {
    this.release()
    heliosClockWanted(this, correctedNow() + HOLD_LEASE_MS)
  }

  private fresh (times: FinalityTimes): boolean {
    return correctedNow() - times.signedAt <= FINALITY_FRESH_MS
  }

  /** An update signed in the future, or long after the block it attests, is not one to count an age from. */
  private note (times: FinalityTimes): void {
    const gap = times.signedAt - times.attestedAt
    if (gap <= 0 || gap > FINALITY_FRESH_MS || times.signedAt > correctedNow() + AHEAD_SLACK_MS) return
    if (this.newest === undefined || times.signedAt > this.newest.signedAt) this.newest = times
  }
}

/** A light client's part in the clock Ethereum's build of Helios reads, which every client of that build in the page shares. */
export interface ClockPart {
  /** Hears a finality update before Helios does; absent for a client that never holds the clock. */
  readonly finality: ((text: string, firstAnswered: boolean) => Promise<void>) | undefined
  /** An attempt to start begins: what the last one held is let go. */
  readonly begins: () => void
  /** A Helios is about to be made, and reads the clock until `failed` or `stop`. */
  readonly runs: () => void
  readonly failed: () => void
  readonly stop: () => void
  readonly refusedMinutes: () => number | undefined
  /** What a synced state says of the block made at `at` (ms): how old it is while this client holds the clock. */
  readonly older: (at: number) => { readonly olderHeadMinutes?: number }
}

/**
 * The part of a client of `network`. Mainnet's follows an older block where its list has a fallback (`fallbacks`): a person's own beacon server has none. Any other
 * client of the build, a test network's, needs the true time for as long as it runs. Gnosis Chain's build has a clock of its own.
 */
export function clockPart (network: LightClientNetwork, fallbacks: boolean, knowTheTime: () => Promise<boolean>): ClockPart {
  if (network === 'mainnet' && fallbacks) {
    const head = new OlderHead(knowTheTime)
    return {
      finality: async (text, firstAnswered) => { await head.served(text, firstAnswered) },
      begins: () => { head.release() },
      runs: () => {},
      failed: () => {},
      stop: () => { head.stop() },
      refusedMinutes: () => head.refusedMinutes,
      older: (at) => heliosClockHeld(head) ? { olderHeadMinutes: Math.max(1, Math.round((correctedNow() - at) / 60_000)) } : {}
    }
  }
  const self = {}
  const leave = (): void => { leaveHeliosClock(self) }
  return { finality: undefined, begins: () => {}, runs: () => { if (network !== 'gnosis') heliosClockWanted(self, Number.POSITIVE_INFINITY) }, failed: leave, stop: leave, refusedMinutes: () => undefined, older: () => ({}) }
}
