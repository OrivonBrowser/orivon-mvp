// The newest block when only a fallback beacon server answers, and its `finality_update` is renewed only as finality
// advances, every 6.4 minutes: Helios refuses a head more than 60 s old, so its clock is held at the moment that update
// was signed (`clock.ts`), for as long as the block is young enough and the fallback keeps answering. Everything Helios
// believes is still signed by the sync committee: what this gives up is only how recent it has to be. When a fallback's old
// update is used at all is `beacon-failover.ts`'s to say.

import { correctedNow, heliosClockHeld, heliosClockWanted, holdHeliosClock } from './clock.js'

/** When mainnet's slot 0 began, in ms. */
const GENESIS_MS = 1_606_824_023_000
const SLOT_MS = 12_000

/** The oldest head Helios takes by its own rule. */
const HELIOS_HEAD_AGE_MS = 60_000

/** How old a finality update may be before it counts as old: a few slots, inside `HELIOS_HEAD_AGE_MS`. */
export const FINALITY_FRESH_MS = 48_000

/**
 * The oldest block a fallback's answer is accepted for. Finality advances every 6.4 minutes, so one missed epoch is 12.8:
 * this covers it, and no more, since it is also how long somebody who controls the fallback can hold a name back.
 */
export const MAX_HEAD_AGE_MS = 15 * 60_000

/** How long one old answer holds the clock: several polls, so a fallback that stops answering is not followed to the limit. */
const HOLD_LEASE_MS = 90_000

/** How long a start's updates may take to be checked once handed over: that is at once, on a machine however loaded. */
const CHECKED_WITHIN_MS = 10_000

/** How far past this computer's corrected clock an update may claim to have been signed: a slot and the clocks' disagreement. */
const AHEAD_SLACK_MS = 30_000

export interface FinalityTimes {
  /** When its signature slot began, and the slot of the block it attests, both in ms since the epoch. */
  readonly signedAt: number
  readonly attestedAt: number
}

const slotStart = (slot: unknown): number | undefined => {
  const number = Number(slot)
  return Number.isSafeInteger(number) && number > 0 ? GENESIS_MS + number * SLOT_MS : undefined
}

/** The times of a finality update; `undefined` for any other answer. */
export function finalityTimes (text: string): FinalityTimes | undefined {
  try {
    const { data } = JSON.parse(text) as { data?: { signature_slot?: unknown, finality_branch?: unknown, attested_header?: { beacon?: { slot?: unknown } } } }
    if (data?.finality_branch === undefined) return undefined
    const signedAt = slotStart(data.signature_slot)
    const attestedAt = slotStart(data.attested_header?.beacon?.slot)
    return signedAt === undefined || attestedAt === undefined ? undefined : { signedAt, attestedAt }
  } catch {
    return undefined
  }
}

/** What says whether the servers have told the time, and asks them: an age is never judged by a wrong clock. */
export interface ChainTime {
  readonly known: () => boolean
  /** Resolves with whether it is known now. Never rejects. */
  readonly learn: () => Promise<boolean>
}

/** What hears the answers handed to Helios. */
export type HeadWatch = Pick<OlderHead, 'served' | 'updates' | 'blockAsked'>

export class OlderHead {
  /** The newest update any server gave, and the one before it: until the newest one's block is here, Helios holds the other's. */
  private newest: FinalityTimes | undefined
  private before: FinalityTimes | undefined
  private refused: number | undefined
  /** Until when the clock may be held for the last answer; `undefined` while it is not held. */
  private lease: number | undefined
  /** A start whose first finality update has not come. */
  private starting = true
  /** Counts the times the clock was let go: an answer still waiting for the time is dropped when it moved on. */
  private turn = 0

  constructor (private readonly time: ChainTime) {}

  /** The age, in minutes, of the block last refused for being past the limit; `undefined` while none is. */
  get refusedMinutes (): number | undefined {
    return this.refused
  }

  /** The age, in minutes, of the block names are read from, made at `at`, while it is older than Helios's own rule allows. */
  minutesAt (at: number): number | undefined {
    const age = correctedNow() - at
    return age > HELIOS_HEAD_AGE_MS && heliosClockHeld() ? Math.round(age / 60_000) : undefined
  }

  /** A new start of the light client: the clock is let go. */
  start (): void {
    this.release()
    this.starting = true
  }

  /** Hears that sync committee updates are about to be handed over. Helios checks a start's against its clock, so that is the true one whatever another light client holds it at. */
  updates (): void {
    if (this.starting) heliosClockWanted(this, correctedNow() + CHECKED_WITHIN_MS)
  }

  /** Hears the finality update about to be handed over, and whether the first beacon server answered that request. */
  async served (text: string, firstAnswered: boolean): Promise<void> {
    const times = finalityTimes(text)
    if (times === undefined) return
    this.starting = false
    this.note(times)
    // While the first server answers, however old, Helios's own rule judges it.
    if (firstAnswered) { this.follow(); return }
    // Helios takes a young block by the true time as well, so the answer is not kept waiting for the servers to tell it: the hold comes when they have.
    if (this.fresh(times) && !this.time.known()) {
      this.follow()
      const turn = this.turn
      // orivon:floating-ok -- `learn` never rejects
      void this.time.learn().then((known) => { if (known && turn === this.turn) this.take(times) })
      return
    }
    const turn = this.turn
    const known = this.time.known() || await this.time.learn()
    if (turn !== this.turn) return
    if (known) this.take(times)
    else this.release()
  }

  /** Holds the clock for `times`, the servers having told the time, or refuses a block past the limit. */
  private take (times: FinalityTimes): void {
    this.note(times)
    const newest = this.newest
    if (newest === undefined) { this.release(); return }
    const now = correctedNow()
    if (now - newest.attestedAt > MAX_HEAD_AGE_MS) {
      this.release()
      this.refused = Math.round((now - newest.attestedAt) / 60_000)
      return
    }
    this.refused = undefined
    this.lease = now + HOLD_LEASE_MS
    this.hold(newest, this.lease)
  }

  /**
   * Helios has checked the newest update and asks for its block, holding the one before until that arrives, seconds later where
   * the server limits blocks. Its clock goes back to that one's moment: a block newer than the clock is never too old to it.
   */
  blockAsked (): void {
    if (this.lease === undefined || this.before === undefined || this.before.attestedAt + MAX_HEAD_AGE_MS < this.lease) return
    this.hold(this.before, this.lease)
  }

  private hold (update: FinalityTimes, lease: number): void {
    holdHeliosClock({ at: update.signedAt, until: Math.min(lease, update.attestedAt + MAX_HEAD_AGE_MS) }, this)
  }

  private release (): void {
    this.turn++
    this.refused = undefined
    this.lease = undefined
    holdHeliosClock(undefined, this)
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
    if (this.newest !== undefined && times.signedAt <= this.newest.signedAt) return
    this.before = this.newest
    this.newest = times
  }
}
