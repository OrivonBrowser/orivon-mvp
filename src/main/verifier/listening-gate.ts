// Whether the verifier host can answer yet, as a request to a host it
// serves needs to know. Pure: the subsystem feeds it the host's events.

type Phase = 'pending' | 'listening' | 'down'

export class ListeningGate {
  private phase: Phase = 'pending'
  private readonly waiting = new Set<() => void>()
  private held: Promise<void> | undefined

  /** `boundMs`: the longest one request waits for a host that says nothing. */
  constructor (private readonly boundMs: number) {}

  /** Whether the host is still on its way up. */
  coming (): boolean { return this.phase === 'pending' }

  /** The host is being (re)started: requests wait for it again. */
  starting (): void { this.enter('pending') }

  listening (): void { this.enter('listening') }

  /** The host failed or exited: a held request goes on and fails the way it would without the gate. */
  down (): void { this.enter('down') }

  /**
   * The host's start waits on `task` (a checkpoint being fetched): a request counts its bound from when the task ends, not
   * from when it arrived, so the task's own time limit is not taken out of the host's time to start.
   */
  hold (task: Promise<unknown>): void {
    const mine: Promise<void> = task.then(() => {}, () => {}).then(() => { if (this.held === mine) this.held = undefined })
    this.held = mine
    // A request already counting its bound waits for the task instead: a restarted host is configured only once the old one has exited.
    this.wake()
  }

  /** Resolves at once unless the host is still coming up; then when it listens, goes down, or the bound passes. */
  async whenSettled (): Promise<void> {
    while (this.phase === 'pending') {
      if (this.held !== undefined) await this.untilHeldOrWoken(this.held)
      else if (await this.boundPassed()) return
    }
  }

  private async boundPassed (): Promise<boolean> {
    return await new Promise<boolean>((resolve) => {
      const done = (passed: boolean): void => {
        clearTimeout(timer)
        this.waiting.delete(release)
        resolve(passed)
      }
      const release = (): void => { done(false) }
      const timer = setTimeout(() => { done(true) }, this.boundMs)
      this.waiting.add(release)
    })
  }

  private async untilHeldOrWoken (held: Promise<void>): Promise<void> {
    let release: () => void = () => {}
    const woken = new Promise<void>((resolve) => { release = resolve })
    this.waiting.add(release)
    try {
      await Promise.race([held, woken])
    } finally {
      this.waiting.delete(release)
    }
  }

  private wake (): void {
    for (const release of [...this.waiting]) release()
  }

  private enter (phase: Phase): void {
    this.phase = phase
    if (phase !== 'pending') this.wake()
  }
}
