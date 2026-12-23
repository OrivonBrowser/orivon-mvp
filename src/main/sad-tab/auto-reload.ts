// Which failed loads Orivon makes again by itself, after what wait, and how often. The watcher asks once for each
// failure; every reload it makes is counted here, and only a load that somebody else started, or one that succeeded,
// starts the count over.
import type { LoadRefusal } from '../route/load-refusals.js'

/** How many times a load is made again for a change of network, or once Orivon can tell what it could not. */
export const MOST_RELOADS = 3
/** The wait after a change of network. */
export const CHANGED_DELAY_MS = 1_000
/** The growing waits after a failure that says the network or the server was not there. */
export const NETWORK_DELAYS_MS: readonly number[] = [1_000, 5_000, 30_000, 60_000, 300_000, 600_000, 1_800_000]
/** Every reload of one address together, whatever the reasons were. */
export const MOST_AUTO_RELOADS = 12

/** Passes in a moment and ends by itself, so it is loaded again whether or not the tab is the one shown. */
export const ERR_NETWORK_CHANGED = -21

/** Timed out, closed, reset, refused, aborted and failed connections; names that did not resolve; no network or route; a proxy that did not answer. */
const NOT_THERE = new Set([-7, -100, -101, -102, -103, -104, -105, -106, -109, -118, -130, -137])

/** `told`: once Orivon can tell what it could not. A number: after that many milliseconds. */
export type ReloadWait = 'told' | number

export class Reloads {
  private url = ''
  private changed = 0
  private step = 0
  private told = 0
  private total = 0

  reset (): void {
    this.url = ''
    this.changed = this.step = this.told = this.total = 0
  }

  /** The wait before loading `url` again after this failure; undefined where it stays failed. */
  plan (url: string, code: number, refusal: LoadRefusal | undefined): ReloadWait | undefined {
    if (this.url !== url) {
      this.reset()
      this.url = url
    }
    if (this.total >= MOST_AUTO_RELOADS) return undefined
    if (refusal !== undefined) return (refusal === 'untold' || refusal === 'unsure') && this.told < MOST_RELOADS ? 'told' : undefined
    if (code === ERR_NETWORK_CHANGED) return this.changed < MOST_RELOADS ? CHANGED_DELAY_MS : undefined
    return NOT_THERE.has(code) ? NETWORK_DELAYS_MS[this.step] : undefined
  }

  /** A planned reload is being made. */
  made (code: number, wait: ReloadWait): void {
    this.total += 1
    if (wait === 'told') this.told += 1
    else if (code === ERR_NETWORK_CHANGED) this.changed += 1
    else this.step += 1
  }
}
