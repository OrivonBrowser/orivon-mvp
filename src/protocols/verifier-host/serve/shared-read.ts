// One call to a row that every caller wanting the same answer waits on. A mount is one profile space's, so what it shares is never handed across spaces.

import type { StepReport } from '../../resolution/progress.js'
import type { SlotClaim } from '../../resolution/slots.js'

/**
 * How a `SharedRead` makes its one call. `signal` ends when no caller waits for the answer any more. `report` is given only when the caller that began the read had one, and
 * says each line to every caller that has one. `claim` is what the call waits for its turn as, and is in front while any caller still waiting is.
 */
export type StartRead<T> = (signal: AbortSignal, report: StepReport | undefined, claim: SlotClaim) => Promise<T>

/**
 * One call, shared by every caller that asks for the same answer before it settles: `start` runs at most once, however many `join`.
 *
 * A joiner's own `signal` ends its own wait only, and the call stops once the last joiner has left. The call is only being kept for later (`SlotClaim`) while every
 * joiner waiting for it asked from behind, so a caller in front that joins a call already waiting for its turn moves it up, and moves it back when that caller leaves.
 */
export class SharedRead<T> {
  private readonly stop = new AbortController()
  private readonly reports: StepReport[] = []
  private readonly claim: SlotClaim
  private waiting = 0
  private front = 0
  private settled = false
  private result: Promise<T> | undefined

  constructor (private readonly start: StartRead<T>, private readonly onSettled: () => void) {
    const front = (): number => this.front
    this.claim = { get behind (): boolean { return front() === 0 } }
  }

  /** The call was stopped because every caller left it: a new caller is not for this call, whose end is still on its way. */
  get cancelled (): boolean {
    return this.stop.signal.aborted
  }

  /** Waits for the answer. Rejects with `signal`'s reason when it ends first, and that alone ends this caller's wait. `behind`: this caller only keeps the answer for later. */
  async join (signal: AbortSignal | undefined, report: StepReport | undefined, behind: boolean): Promise<T> {
    signal?.throwIfAborted()
    this.waiting++
    if (!behind) this.front++
    if (report !== undefined) this.reports.push(report)
    try {
      this.result ??= this.begin(report !== undefined)
      const result = this.result
      return await new Promise<T>((resolve, reject) => {
        const onAbort = (): void => { reject(signal?.reason) }
        signal?.addEventListener('abort', onAbort, { once: true })
        result.then(
          (value) => { signal?.removeEventListener('abort', onAbort); resolve(value) },
          (error: unknown) => { signal?.removeEventListener('abort', onAbort); reject(error) }
        )
      })
    } finally {
      this.waiting--
      if (!behind) this.front--
      if (report !== undefined) this.reports.splice(this.reports.indexOf(report), 1)
      if (this.waiting === 0 && !this.settled) this.stop.abort(signal?.reason)
    }
  }

  private begin (lines: boolean): Promise<T> {
    const said: StepReport = (detail, fraction) => { for (const report of [...this.reports]) report(detail, fraction) }
    const result = this.start(this.stop.signal, lines ? said : undefined, this.claim)
    // Observed whatever happens: a call every caller has left still needs its rejection caught here.
    const over = (): void => { this.settled = true; this.onSettled() }
    result.then(over, over)
    return result
  }
}
