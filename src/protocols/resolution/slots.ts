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
  /** Hands the waiter its slot; `behind` is what its claim said when it was chosen. */
  readonly grant: (behind: boolean) => void
  readonly claim: SlotClaim | undefined
  readonly line: SlotLine | undefined
}

/**
 * At most `limit` tasks at once; the rest wait their turn, those in front before
 * those behind, each side in order. While both wait, one slot in `FRONT_TURNS + 1`
 * goes behind, so neither side is ever held back for as long as the other keeps coming.
 *
 * `behindWhileFront`, when given, caps how many tasks started as behind run at once while a task in front is waiting or running: past it no
 * task behind is let in, however many wait, until one of those running ends or no task in front is left. Tasks already running are never
 * stopped, and with no task in front the limit is the only bound. A pool whose tasks are slow and share what they fetch with the ones in
 * front uses it, since a task already running cannot be slowed by what comes after it: keeping the few that run behind is what leaves the
 * ones in front the room.
 *
 * A slot a finishing task frees is handed to the next WAITER directly
 * (`fill`, below), never freed and then re-taken by whoever calls `run`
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
  /** How many of the running tasks were let in as behind, and how many in front. */
  private runningBehind = 0
  private runningFront = 0
  /** Slots given to the front since the last one behind, counted only while somebody behind waits. */
  private passed = 0
  private readonly waiting: Waiter[] = []

  constructor (private limit: number, private readonly behindWhileFront?: number) {}

  /**
   * Changes how many tasks may run at once. A rise lets queued callers in at once, in order; a fall takes effect as running tasks
   * finish, none is stopped.
   */
  setLimit (limit: number): void {
    this.limit = limit
    this.fill()
  }

  /** Hands every free slot to a waiter that may take it, counted in the same step, so no window shows it as merely free: more than one at a time when a rise in the limit, or a cap that no longer holds, makes room for several. */
  private fill (): void {
    while (this.active < this.limit) {
      const next = this.take()
      if (next === undefined) return
      this.hold(next.line)
      this.start(next)
    }
  }

  /** True if a task of no line would start immediately right now, with no
   * queueing -- a scheduler choosing between several pools (gateways.ts's
   * `candidates()`) reads this to prefer one with room over one that is
   * merely usable. */
  get free (): boolean {
    return this.active < this.limit && this.waiting.every((waiter) => waiter.line?.full() === true)
  }

  /** Whether a task in front, one something waits on, is waiting for a slot or running in one. Read live: it is false again the moment the last of them ends. */
  get frontBusy (): boolean {
    return this.runningFront > 0 || this.waiting.some((waiter) => waiter.claim?.behind !== true && waiter.line?.full() !== true)
  }

  /** Whether a task with `claim` is past the cap on those behind: one behind arrives while a task in front waits or runs and the tasks behind that run are all the cap allows. */
  private capped (claim: SlotClaim | undefined): boolean {
    return claim?.behind === true && this.behindWhileFront !== undefined && this.runningBehind >= this.behindWhileFront && this.frontBusy
  }

  private take (): Waiter | undefined {
    let front: Waiter | undefined
    let behind: Waiter | undefined
    // Past its cap, nobody behind is let in while a task in front waits or runs.
    const capped = this.capped({ behind: true })
    const fewer = (next: Waiter, best: Waiter | undefined): boolean => best === undefined || (next.line?.held ?? 0) < (best.line?.held ?? 0)
    for (const waiter of this.waiting) {
      if (waiter.line?.full() === true) continue
      if (waiter.claim?.behind === true) {
        if (!capped && fewer(waiter, behind)) behind = waiter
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

  /** Grants `next` its slot, counting it among those behind or in front as its claim says now. */
  private start (next: Waiter): void {
    const behind = next.claim?.behind === true
    this.count(behind, 1)
    next.grant(behind)
  }

  private count (behind: boolean, by: 1 | -1): void {
    if (behind) this.runningBehind += by
    else this.runningFront += by
  }

  private hold (line: SlotLine | undefined): void {
    this.active++
    if (line !== undefined) line.held++
  }

  private release (wasBehind: boolean, line: SlotLine | undefined): void {
    this.count(wasBehind, -1)
    this.active--
    if (line !== undefined) line.held--
    // Over a lowered limit the slot is given up: `fill` hands on only what is under the limit.
    this.fill()
  }

  async run<T> (task: () => Promise<T>, signal?: AbortSignal, claim?: SlotClaim, line?: SlotLine): Promise<T> {
    if (signal?.aborted === true) throw signal.reason
    let behind = false
    if (this.active >= this.limit || this.capped(claim) || line?.full() === true) {
      behind = await new Promise<boolean>((resolve, reject) => {
        const onAbort = (): void => {
          const index = this.waiting.indexOf(waiter)
          if (index !== -1) this.waiting.splice(index, 1)
          reject(signal?.reason)
        }
        const waiter: Waiter = {
          claim,
          line,
          grant: (granted) => {
            signal?.removeEventListener('abort', onAbort)
            resolve(granted)
          }
        }
        signal?.addEventListener('abort', onAbort, { once: true })
        this.waiting.push(waiter)
      })
    } else {
      this.hold(line)
      behind = claim?.behind === true
      this.count(behind, 1)
    }
    try {
      return await task()
    } finally {
      this.release(behind, line)
    }
  }
}
