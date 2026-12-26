// One gateway's slots, shared out by partition: a partition holds at most its share of them, so requests that hang in one partition
// cannot keep another's from starting. A slot held by a hung request cannot be taken back, so the share is a fixed bound and not a
// loan that is repaid when someone else asks.

import { Slots } from '../resolution/slots.js'
import type { SlotClaim } from '../resolution/slots.js'

export class PartitionSlots {
  private readonly all: Slots
  /** The queue in front of `all` of each partition that has a request running or waiting. */
  private readonly queues = new Map<string, { readonly own: Slots, users: number }>()

  /** @param share the most slots one partition holds at once; absent, a partition may hold them all */
  constructor (limit: number, private readonly share?: number) {
    if (share !== undefined && !(Number.isInteger(share) && share >= 1)) throw new Error('a partition share is at least one slot')
    this.all = new Slots(limit)
  }

  /** True if a request would start at once right now: slots to spare and nobody waiting for them. A partition at its share still waits. */
  get free (): boolean {
    return this.all.free
  }

  /**
   * Runs `task` once one of the slots is free and `partition` holds fewer than its share. A request with no partition is never held to a
   * share. `signal` aborting gives up a request that is waiting, in either line, and rejects with its reason. `claim` is what the
   * request waits as in either line (`Slots`): one behind gives way to one in front of the same line.
   */
  async run<T> (task: () => Promise<T>, signal?: AbortSignal, partition?: string, claim?: SlotClaim): Promise<T> {
    if (partition === undefined || this.share === undefined) return await this.all.run(task, signal, claim)
    let queue = this.queues.get(partition)
    if (queue === undefined) {
      queue = { own: new Slots(this.share), users: 0 }
      this.queues.set(partition, queue)
    }
    const mine = queue
    mine.users++
    try {
      return await mine.own.run(async () => await this.all.run(task, signal, claim), signal, claim)
    } finally {
      mine.users--
      if (mine.users === 0 && this.queues.get(partition) === mine) this.queues.delete(partition)
    }
  }
}
