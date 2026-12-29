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

  /**
   * A request is going out through the tunnel for `load` (the load whose work is running, when none is given): its watchers are told while none has been answered. For a request this host does not
   * send itself but asks main to carry, which `returned` ends when its answer is in.
   */
  leaving (load: object | undefined = running.getStore()): void {
    if (!this.answeredYet) this.ask(load)
  }

  /** A request through the tunnel has been answered: the first one opens the tunnel for every load, whichever load's it was. */
  returned (): void {
    if (this.answeredYet) return
    this.answeredYet = true
    this.answer()
  }

  /** `fetch` as it was, telling the load a request is for, and every watcher of the first answer it brings. A watcher's failure never reaches a request. */
  watching (fetch: WebFetch): WebFetch {
    return async (url, init) => {
      const carried = !onThisComputer(url)
      if (carried) this.leaving()
      const response = await fetch(url, init)
      if (carried) this.returned()
      return response
    }
  }

  /**
   * A call to a reader that main carries to the integration, for the work that is running (`inLoad`): its requests leave by this tunnel without passing the host, so the work's
   * load is told that one goes out while none has been answered. The call only asks. What it answers is the reader's word, which may come from its own store, so it never
   * answers the latch: `answeredThrough` does, on main's word that a byte came back through the tunnel's front. `call`'s own failure is the caller's.
   */
  async carrying<T> (call: () => Promise<T>): Promise<T> {
    if (!this.answeredYet) this.ask(running.getStore())
    return await call()
  }

  /** The first byte of an answer came back through the tunnel, from a request that did not pass the host: every watcher is told of it once. */
  answeredThrough (): void {
    if (this.answeredYet) return
    this.answeredYet = true
    this.answer()
  }

  /** What carries the tunnel changed, so nothing has answered through it as it is now: the next load that goes out through it waits for a first answer again. Loads already watching are not told again of an answer they have had. */
  forget (): void {
    this.answeredYet = false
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
