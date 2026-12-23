// A queue one reader waits on: what the program prints, what the bridge is asked and the program's exit arrive in the order they happened, and the
// reader that is reading an answer takes them one at a time, with a limit on the wait and a way out when the call is cancelled.

export class EventQueue<T> {
  private readonly items: T[] = []
  private wake: (() => void) | undefined

  push (item: T): void {
    this.items.push(item)
    this.wake?.()
  }

  /** The next event, `timeout` when none came within `timeoutMs`, or `aborted` when `signal` fired first. */
  async next (timeoutMs: number | undefined, signal: AbortSignal): Promise<T | 'timeout' | 'aborted'> {
    for (;;) {
      if (signal.aborted) return 'aborted'
      const item = this.items.shift()
      if (item !== undefined) return item
      const outcome = await new Promise<'woken' | 'timeout' | 'aborted'>((resolve) => {
        const timer = timeoutMs === undefined ? undefined : setTimeout(() => { done('timeout') }, timeoutMs)
        const onAbort = (): void => { done('aborted') }
        const done = (how: 'woken' | 'timeout' | 'aborted'): void => {
          clearTimeout(timer)
          signal.removeEventListener('abort', onAbort)
          this.wake = undefined
          resolve(how)
        }
        signal.addEventListener('abort', onAbort, { once: true })
        this.wake = () => { done('woken') }
      })
      if (outcome !== 'woken') return outcome
    }
  }

  /** Throws away what has not been read. */
  clear (): void {
    this.items.length = 0
  }
}
