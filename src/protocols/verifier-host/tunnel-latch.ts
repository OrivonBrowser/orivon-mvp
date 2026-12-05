// Whether a tunnel has carried a request that was answered, and which load a request that goes out through it belongs to. A load that goes through a
// tunnel nobody has used yet waits for the first connection, which is the slow one; once any request through the tunnel has come back, the tunnel is
// open and no later load waits on it.

import { AsyncLocalStorage } from 'node:async_hooks'
import { isLoopbackHost } from '../../broker/policy/origin.js'
import type { WebFetch } from './egress.js'

/** What a load that watches a tunnel is told. */
export interface TunnelWatch {
  /** A request of the watched load goes out through the tunnel while none has been answered. */
  readonly asked: () => void
  /** The first response any request through the tunnel brought, whichever load sent it. */
  readonly answered: () => void
}

/** The load whose work is running, which the requests it sends are for. */
const running = new AsyncLocalStorage<object>()

/**
 * Runs `run` as the work of `load`: a request that `run` sends through a tunnel, and any work it starts (a timer, a promise it leaves pending), is
 * the load's, for as long as a watch on `load` is held. Absent `load`: `run` is no load's work.
 */
export function inLoad<T> (load: object | undefined, run: () => T): T {
  return load === undefined ? run() : running.run(load, run)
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
  private readonly listening = new Map<object, Set<TunnelWatch>>()

  hasAnswered (): boolean {
    return this.answeredYet
  }

  /** How many watchers are waiting, for a test that a load leaves none. */
  watchers (): number {
    let count = 0
    for (const watches of this.listening.values()) count += watches.size
    return count
  }

  /**
   * Tells `watch` of each request `load` sends while none has been answered, and of the first answer. A request sent outside `inLoad`, or for another
   * load, is not `load`'s: a light client's own sync loop and a refresh several loads share tell no load. Returns how to stop.
   */
  watch (load: object, watch: TunnelWatch): () => void {
    let watches = this.listening.get(load)
    if (watches === undefined) {
      watches = new Set()
      this.listening.set(load, watches)
    }
    watches.add(watch)
    return () => {
      watches.delete(watch)
      if (watches.size === 0 && this.listening.get(load) === watches) this.listening.delete(load)
    }
  }

  /** `fetch` as it was, telling the load a request is for, and every watcher of the first answer it brings. A watcher's failure never reaches a request. */
  watching (fetch: WebFetch): WebFetch {
    return async (url, init) => {
      const carried = !onThisComputer(url)
      if (carried && !this.answeredYet) this.ask(running.getStore())
      const response = await fetch(url, init)
      if (carried && !this.answeredYet) {
        this.answeredYet = true
        this.answer()
      }
      return response
    }
  }

  /**
   * A request main carries through this tunnel for the work that is running (`inLoad`), as `watching` says of a fetch the host sends itself: the work's load is told of it while
   * none has been answered, and every watcher of the first answer. `call` is the request, whose own failure is the caller's; `proves` says whether its answer holds bytes that
   * came back through the tunnel. An answer that holds none (a call that only fixes what will be read, a read that returned nothing) leaves the latch as it was, so a tunnel that
   * carried nothing back is never told as open.
   */
  async carrying<T> (call: () => Promise<T>, proves: (answer: T) => boolean): Promise<T> {
    if (!this.answeredYet) this.ask(running.getStore())
    const answer = await call()
    if (!this.answeredYet && proves(answer)) {
      this.answeredYet = true
      this.answer()
    }
    return answer
  }

  private ask (load: object | undefined): void {
    const watches = load === undefined ? undefined : this.listening.get(load)
    if (watches !== undefined) this.tell(watches, (watch) => { watch.asked() })
  }

  private answer (): void {
    this.tell([...this.listening.values()].flatMap((watches) => [...watches]), (watch) => { watch.answered() })
  }

  private tell (watches: Iterable<TunnelWatch>, each: (watch: TunnelWatch) => void): void {
    for (const watch of watches) {
      try {
        each(watch)
      } catch {
        // A watcher's bug is the watcher's: it never reaches a request.
      }
    }
  }
}
