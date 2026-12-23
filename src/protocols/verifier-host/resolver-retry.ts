// When the page of a name whose resolver could not answer asks again. A resolver says no time of its own across the standards' door
// (a failed call carries only a code), so the host paces it: soon at first, then further apart, up to a quarter of an hour, counted
// from the first failure of that name, so a name asked many times in one load does not skip ahead.

/** The wait before the next ask, by how long the name has been failing: the first entry whose `under` the age has not reached. */
export const RESOLVER_RETRY_STEPS: ReadonlyArray<{ readonly under: number, readonly waitMs: number }> = [
  { under: 10_000, waitMs: 10_000 },
  { under: 40_000, waitMs: 30_000 },
  { under: 100_000, waitMs: 60_000 },
  { under: 400_000, waitMs: 5 * 60_000 }
]
export const RESOLVER_RETRY_MAX_MS = 15 * 60_000
/** A name not asked for this long after its last failure starts over. */
const FORGET_MS = 2 * RESOLVER_RETRY_MAX_MS
const MAX_KEPT = 64

export class ResolverRetry {
  private readonly failing = new Map<string, { readonly since: number, readonly last: number }>()

  constructor (private readonly now: () => number = Date.now) {}

  /** The wait to put on this failure of `name`. */
  failed (name: string): number {
    const at = this.now()
    const known = this.failing.get(name)
    const since = known === undefined || at - known.last >= FORGET_MS ? at : known.since
    this.failing.delete(name)
    this.failing.set(name, { since, last: at })
    for (const oldest of this.failing.keys()) {
      if (this.failing.size <= MAX_KEPT) break
      this.failing.delete(oldest)
    }
    return RESOLVER_RETRY_STEPS.find((step) => at - since < step.under)?.waitMs ?? RESOLVER_RETRY_MAX_MS
  }

  answered (name: string): void {
    this.failing.delete(name)
  }
}
