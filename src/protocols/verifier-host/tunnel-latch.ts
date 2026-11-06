// Whether a tunnel has carried a request that was answered. A load that goes through a tunnel nobody has used yet waits for the first
// connection, which is the slow one; once any request through the tunnel has come back, the tunnel is open and no later load waits on it.

import { isLoopbackHost } from '../../broker/policy/origin.js'
import type { WebFetch } from './egress.js'

/** What a load that watches a tunnel is told. */
export interface TunnelWatch {
  /** A request goes out through the tunnel while none has been answered. The latch does not know whose request it is, so every watching load is told. */
  readonly asked: () => void
  /** The first response any request through the tunnel brought. */
  readonly answered: () => void
}

/** Whether `url` names this computer, which no tunnel carries a request to. */
function onThisComputer (url: string): boolean {
  try {
    return isLoopbackHost(new URL(url).hostname)
  } catch {
    return false
  }
}

export class TunnelLatch {
  private answeredYet = false
  private readonly listening = new Set<TunnelWatch>()

  hasAnswered (): boolean {
    return this.answeredYet
  }

  /** How many watchers are waiting, for a test that a load leaves none. */
  watchers (): number {
    return this.listening.size
  }

  /** Tells `watch` of each request that goes out while none has been answered, and once of the first answer. Returns how to stop. */
  watch (watch: TunnelWatch): () => void {
    this.listening.add(watch)
    return () => { this.listening.delete(watch) }
  }

  /** `fetch` as it was, telling the watchers of the requests it sends and of the first answer it brings. A watcher's failure never reaches a request. */
  watching (fetch: WebFetch): WebFetch {
    return async (url, init) => {
      const carried = !onThisComputer(url)
      if (carried && !this.answeredYet) this.tell((watch) => { watch.asked() })
      const response = await fetch(url, init)
      if (carried && !this.answeredYet) {
        this.answeredYet = true
        this.tell((watch) => { watch.answered() })
      }
      return response
    }
  }

  private tell (each: (watch: TunnelWatch) => void): void {
    for (const watch of [...this.listening]) {
      try {
        each(watch)
      } catch {
        // A watcher's bug is the watcher's: it never reaches a request.
      }
    }
  }
}
