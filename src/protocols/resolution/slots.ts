/**
 * What a task waiting for a slot is for. One behind is only being kept for later (a first visit's own copy of the app
 * the page is loading) and gives way to a task something waits on now. Read when a slot is free, so whoever holds the
 * object may raise it while the task waits.
 */
export interface SlotClaim {
  readonly behind: boolean
}

/** How many freed slots in a row go to the front while somebody behind waits, before one goes behind. */
export const FRONT_TURNS = 3

interface Waiter {
  readonly grant: () => void
  readonly claim: SlotClaim | undefined
}

/**
 * At most `limit` tasks at once; the rest wait their turn, those in front before
 * those behind, each side in order. While both wait, one slot in `FRONT_TURNS + 1`
 * goes behind, so neither side is ever held back for as long as the other keeps coming.
 *
 * A slot a finishing task frees is handed to the next WAITER directly
 * (`release`, below), never freed and then re-taken by whoever calls `run`
 * next. Freeing it first would let it count as free while the waiter it was
 * meant for is still an unsettled promise (its own `active++` would run only
 * once its `await` resumes, a microtask after `release`), so a brand-new
 * caller arriving inside that window could take it too, and both would hold
 * one slot. `../../loader/reach/slots.ts`'s `createReachSlotPool` does the
 * same: the releaser adjusts the count for whoever it hands the slot to, in
 * the same synchronous step.
 *
 * `signal`, if given to `run`, lets a QUEUED caller give up: aborting it
 * removes the waiter from the queue and rejects with `signal.reason`,
 * without ever having held a slot. Used by a hedged gateway attempt whose
 * sibling already answered -- the loser is removed from the queue rather
 * than run at all once nothing needs it.
 */
export class Slots {
  private active = 0
  /** Slots given to the front since the last one behind, counted only while somebody behind waits. */
  private passed = 0
  private readonly waiting: Waiter[] = []

  constructor (private limit: number) {}

  /**
   * Changes how many tasks may run at once. A rise lets queued callers in at once, in order; a fall takes effect as running tasks
   * finish, none is stopped.
   */
  setLimit (limit: number): void {
    this.limit = limit
    while (this.active < this.limit) {
      const next = this.take()
      if (next === undefined) return
      this.active++
      next.grant()
    }
  }

  /** True if `run` would start its task immediately right now, with no
   * queueing -- a scheduler choosing between several pools (gateways.ts's
   * `candidates()`) reads this to prefer one with room over one that is
   * merely usable. */
  get free (): boolean {
    return this.active < this.limit && this.waiting.length === 0
  }

  private take (): Waiter | undefined {
    const behind = this.waiting.findIndex((waiter) => waiter.claim?.behind === true)
    const front = this.waiting.findIndex((waiter) => waiter.claim?.behind !== true)
    if (behind === -1 || front === -1) {
      this.passed = 0
      return this.waiting.shift()
    }
    const turnBehind = this.passed === FRONT_TURNS
    this.passed = turnBehind ? 0 : this.passed + 1
    return this.waiting.splice(turnBehind ? behind : front, 1)[0]
  }

  private release (): void {
    // Over a lowered limit the slot is given up, not handed on.
    const next = this.active > this.limit ? undefined : this.take()
    if (next === undefined) {
      this.active--
      return
    }
    // The count is unchanged: one task's slot becomes the very next task's,
    // in the same step, with no window where it is merely "free".
    next.grant()
  }

  async run<T> (task: () => Promise<T>, signal?: AbortSignal, claim?: SlotClaim): Promise<T> {
    if (signal?.aborted === true) throw signal.reason
    if (this.active >= this.limit) {
      await new Promise<void>((resolve, reject) => {
        const onAbort = (): void => {
          const index = this.waiting.indexOf(waiter)
          if (index !== -1) this.waiting.splice(index, 1)
          reject(signal?.reason)
        }
        const waiter: Waiter = {
          claim,
          grant: () => {
            signal?.removeEventListener('abort', onAbort)
            resolve()
          }
        }
        signal?.addEventListener('abort', onAbort, { once: true })
        this.waiting.push(waiter)
      })
    } else {
      this.active++
    }
    try {
      return await task()
    } finally {
      this.release()
    }
  }
}
