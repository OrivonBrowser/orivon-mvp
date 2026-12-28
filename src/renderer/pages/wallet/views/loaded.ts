// What a view of the sites' addresses fetched from main, kept until main says something under the page changed or the view is
// left. A view that asks for it while the page's count is the one it fetched at gets the held answer; a newer count fetches again
// and shows the held answer until the new one arrives, so a redraw never blinks to empty.
import type { PageContext } from '../types.js'

export interface Loaded<T> {
  /** The answer held, starting a fetch when the page's count is newer than the one it was fetched at. */
  read: (ctx: PageContext) => T | null
  /** The next read fetches again and meanwhile shows the answer held. */
  refresh: () => void
  /** Throws the answer away, so the next read fetches. */
  reset: () => void
}

/** `fetch` answers null for a reply that is not what was asked, which leaves what is held. */
export function loaded<T> (fetch: (ctx: PageContext) => Promise<T | null>): Loaded<T> {
  let held: T | null = null
  let seenAt = -1
  let turn = 0
  return {
    read (ctx) {
      if (seenAt === ctx.version) return held
      seenAt = ctx.version
      turn += 1
      const mine = turn
      void fetch(ctx).then((answer) => {
        // A later fetch answers for this one: the oldest never overwrites it.
        if (mine !== turn || answer === null) return
        held = answer
        ctx.repaint()
      })
      return held
    },
    refresh () {
      seenAt = -1
    },
    reset () {
      held = null
      seenAt = -1
      turn += 1
    }
  }
}
