// The provider calls whose work has not ended, per key. A caller that stops waiting does not always stop the work, so the router counts
// the work and not the wait: the limit on calls in flight then bounds what can be started.
import { USE_LIMITS } from '../../contracts/index.js'

export interface ProviderWork {
  /** How many calls held under `key` have not ended. */
  count (key: string): number
  /** Counts `work` against `key` until it ends, whoever has stopped waiting for it; a provider that never ends frees the slot one `maxCallMs` after the deadline. */
  hold (key: string, work: Promise<unknown>, deadlineAt: number): void
}

export function createProviderWork (now: () => number): ProviderWork {
  const running = new Map<string, number>()
  return {
    count: (key) => running.get(key) ?? 0,
    hold (key, work, deadlineAt) {
      running.set(key, (running.get(key) ?? 0) + 1)
      let released = false
      const release = (): void => {
        if (released) return
        released = true
        clearTimeout(backstop)
        const left = (running.get(key) ?? 1) - 1
        if (left <= 0) running.delete(key)
        else running.set(key, left)
      }
      const backstop = setTimeout(release, Math.max(0, deadlineAt + USE_LIMITS.maxCallMs - now()))
      backstop.unref?.()
      void work.then(release, release)
    }
  }
}
