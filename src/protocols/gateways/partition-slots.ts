// One gateway's slots, shared out by partition. A partition may hold more than its share only while its requests are being
// answered: a short read gives a borrowed slot back soon, and a free slot goes first to the partition holding fewest. One whose
// requests hang stays at its share, since a slot held by a hung request cannot be taken back. A pool whose share is also a bound
// on what one partition may make the source do at once lends nothing.

import { Slots } from '../resolution/slots.js'
import type { SlotClaim, SlotLine } from '../resolution/slots.js'

interface Line extends SlotLine {
  /** Whether the last request of the partition to end was answered. */
  answered: boolean
  /** Its requests running or waiting: the line is forgotten at none. */
  users: number
}

export class PartitionSlots {
  private readonly all: Slots
  /** The line of each partition that has a request running or waiting; requests made for none share one that is never full. */
  private readonly lines = new Map<string | undefined, Line>()

  /**
   * @param share the slots one partition may hold while none of its requests is answered; absent, a partition may always hold them all
   * @param lends false where the share is the most a partition ever holds, answered or not
   */
  constructor (limit: number, private readonly share?: number, private readonly lends = true) {
    if (share !== undefined && !(Number.isInteger(share) && share >= 1)) throw new Error('a partition share is at least one slot')
    this.all = new Slots(limit)
  }

  /** True if a request of a partition holding none would start at once right now. */
  get free (): boolean {
    return this.all.free
  }

  /**
   * Runs `task` once one of the slots is free for `partition`. A request with no partition is never held to a share.
   * `signal` aborting gives up a request that is waiting and rejects with its reason. `claim` is what the request waits
   * as (`Slots`): one behind gives way to one in front.
   */
  async run<T> (task: () => Promise<T>, signal?: AbortSignal, partition?: string, claim?: SlotClaim): Promise<T> {
    if (this.share === undefined) return await this.all.run(task, signal, claim)
    const line = this.lines.get(partition) ?? this.open(partition, this.share)
    line.users++
    try {
      return await this.all.run(async () => {
        try {
          const value = await task()
          line.answered = this.lends
          return value
        } catch (error) {
          // A caller that left says nothing of whether the partition is being answered.
          if (signal?.aborted !== true) line.answered = false
          throw error
        }
      }, signal, claim, line)
    } finally {
      line.users--
      if (line.users === 0) this.lines.delete(partition)
    }
  }

  private open (partition: string | undefined, share: number): Line {
    const line: Line = { held: 0, users: 0, answered: false, full: () => partition !== undefined && !line.answered && line.held >= share }
    this.lines.set(partition, line)
    return line
  }
}
