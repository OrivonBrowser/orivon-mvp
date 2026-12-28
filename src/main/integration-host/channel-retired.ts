// What one host's channel remembers of the spaces the browser retired, so that a call that carries a stamp is never posted after its stamp was retired. A call can wait in main
// (behind the window of calls the integration is handed at once, or for a host that is still starting) while the person deletes the site or clears cached data; the retirement is
// sent at once, and a call posted after it would write under a stamp that is never handed again and never told again. No Electron.

/**
 * The most retired stamps one channel keeps. Past it the oldest is dropped, and what is dropped is not forgotten: `lostThrough` remembers the newest retirement a stamp was dropped from,
 * and every call that was routed before it and still carries a stamp is refused, since it can no longer be told apart from a call of the dropped stamp. The bound fails closed: it
 * refuses calls that might have been fine, and posts none that was not.
 */
export const MAX_RETIRED_KEPT = 4096

/** What had been retired when a call was routed: the count of retirements, and how many of them were a clear. */
export interface RetiredMark {
  readonly retirements: number
  readonly clears: number
}

export interface RetiredSpaces {
  /** Records a retirement the browser told the document: `spaces`, or with `cleared` every stamp there is. */
  readonly retire: (spaces: readonly string[], cleared: boolean) => void
  /** What has been retired so far, to be taken when a call is routed and handed to `refuses` when it is about to be posted. */
  readonly mark: () => RetiredMark
  /** Whether a call that carries `stamp` and was routed at `routed` must not be posted: its stamp is retired, a clear came after it was routed, or a retirement it cannot be told from was dropped. A call with no stamp serves no site's space and is never refused here. */
  readonly refuses: (stamp: string | undefined, routed: RetiredMark) => boolean
  /**
   * Whether a call that carries the site id `id` and was routed at `routed` must not be posted: a Delete ended the id (told with `retire`, which holds it as it holds a stamp) or one it cannot be told from was dropped. A
   * clear never ends an id, so a call that carries one is not refused for it.
   */
  readonly refusesId: (id: string | undefined, routed: RetiredMark) => boolean
}

export function createRetiredSpaces (limit: number = MAX_RETIRED_KEPT): RetiredSpaces {
  /** Each retired stamp with the number of the retirement that named it, oldest first. */
  const kept = new Map<string, number>()
  let retirements = 0
  let clears = 0
  let lostThrough = 0
  return {
    retire (spaces, cleared) {
      retirements += 1
      if (cleared) clears += 1
      for (const space of spaces) {
        kept.delete(space)
        kept.set(space, retirements)
        if (kept.size > limit) {
          const [oldest, at] = kept.entries().next().value as [string, number]
          kept.delete(oldest)
          lostThrough = Math.max(lostThrough, at)
        }
      }
    },
    mark: () => ({ retirements, clears }),
    // A call routed after a retirement is handed a stamp made after it (a retired stamp is never handed again), so only a call routed before one can carry a stamp it retired.
    refuses: (stamp, routed) => stamp !== undefined && (kept.has(stamp) || clears !== routed.clears || lostThrough > routed.retirements),
    refusesId: (id, routed) => id !== undefined && (kept.has(id) || lostThrough > routed.retirements)
  }
}
