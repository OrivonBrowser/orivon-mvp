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

/**
 * Whose a task is, where the slots are shared out: a free slot goes to the waiting line that holds fewest, and never to
 * one that is full. `held` is counted here.
 */
export interface SlotLine {
  held: number
  full: () => boolean
}

interface Waiter {
  readonly grant: () => void
  readonly claim: SlotClaim | undefined
  readonly line: SlotLine | undefined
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

  constructor (private readonly limit: number) {}

  /** True if a task of no line would start immediately right now, with no
   * queueing -- a scheduler choosing between several pools (gateways.ts's
   * `candidates()`) reads this to prefer one with room over one that is
   * merely usable. */
  get free (): boolean {
    // A free slot is never left beside a waiter that may take it, so whoever still waits belongs to a full line.
    return this.active < this.limit
  }

  private take (): Waiter | undefined {
    let behind: Waiter | undefined
    let front: Waiter | undefined
    const fewer = (next: Waiter, best: Waiter | undefined): boolean => best === undefined || (next.line?.held ?? 0) < (best.line?.held ?? 0)
    for (const waiter of this.waiting) {
      if (waiter.line?.full() === true) continue
      if (waiter.claim?.behind === true) {
        if (fewer(waiter, behind)) behind = waiter
      } else if (fewer(waiter, front)) front = waiter
    }
    let next = front ?? behind
    if (behind === undefined || front === undefined) this.passed = 0
    else {
      const turnBehind = this.passed === FRONT_TURNS
      this.passed = turnBehind ? 0 : this.passed + 1
      if (turnBehind) next = behind
    }
    if (next !== undefined) this.waiting.splice(this.waiting.indexOf(next), 1)
    return next
  }

  private hold (line: SlotLine | undefined): void {
    this.active++
    if (line !== undefined) line.held++
  }

  /** Hands every free slot to a waiter that may take it, counted in the same step, so no window shows it as merely free. */
  private fill (): void {
    while (this.active < this.limit) {
      const next = this.take()
      if (next === undefined) return
      this.hold(next.line)
      next.grant()
    }
  }

  private release (line: SlotLine | undefined): void {
    this.active--
    if (line !== undefined) line.held--
    this.fill()
  }

  async run<T> (task: () => Promise<T>, signal?: AbortSignal, claim?: SlotClaim, line?: SlotLine): Promise<T> {
    if (signal?.aborted === true) throw signal.reason
    if (this.active >= this.limit || line?.full() === true) {
      await new Promise<void>((resolve, reject) => {
        const onAbort = (): void => {
          const index = this.waiting.indexOf(waiter)
          if (index !== -1) this.waiting.splice(index, 1)
          reject(signal?.reason)
        }
        const waiter: Waiter = {
          claim,
          line,
          grant: () => {
            signal?.removeEventListener('abort', onAbort)
            resolve()
          }
        }
        signal?.addEventListener('abort', onAbort, { once: true })
        this.waiting.push(waiter)
      })
    } else {
      this.hold(line)
    }
    try {
      return await task()
    } finally {
      this.release(line)
    }
  }
}
