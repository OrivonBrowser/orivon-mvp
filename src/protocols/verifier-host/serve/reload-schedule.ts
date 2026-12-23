// When an error page for content that did not arrive loads again by itself: a few times, further apart each time, and
// then no more, so a tab nobody is looking at stops asking. The count is per site, path and partition, and starts over
// once the page loads or after `FORGET_MS` with no failure.

/** Seconds before each reload, in order. */
export const CONTENT_RELOADS_S: readonly number[] = [5, 20, 60]
export const FORGET_MS = 10 * 60_000
const MAX_KEPT = 64

export class ReloadSchedule {
  private readonly kept = new Map<string, { readonly count: number, readonly at: number }>()

  constructor (private readonly now: () => number = Date.now) {}

  /** Seconds until the page that just failed loads again, or undefined once it has had its tries. */
  next (key: string): number | undefined {
    const known = this.kept.get(key)
    const count = known === undefined || this.now() - known.at >= FORGET_MS ? 0 : known.count
    this.kept.delete(key)
    this.kept.set(key, { count: count + 1, at: this.now() })
    for (const oldest of this.kept.keys()) {
      if (this.kept.size <= MAX_KEPT) break
      this.kept.delete(oldest)
    }
    return CONTENT_RELOADS_S[count]
  }

  done (key: string): void {
    this.kept.delete(key)
  }
}
