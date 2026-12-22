// The bounded pool: `mapBounded` runs one piece of work over a list, a fixed number at a time. The bundle's asset fetch
// (`forEachBounded`, asset.ts) stops it at the first refusal; the restore of the installed apps (electron/restore.ts) never does.

/** Lanes that join the pool once `when` settles (`when` never rejects: a rejection ends the run). */
export interface WiderLanes {
  readonly lanes: number
  readonly when: Promise<unknown>
}

/** The indexes `0 .. length - 1`, once each, in order. */
export function inputOrder (length: number): () => number | undefined {
  let next = 0
  return () => next < length ? next++ : undefined
}

/**
 * Runs `work` over `items`, at most `limit` at once (`more.lanes` more once `more.when` settles, or none when the first lanes
 * are through by then), each item starting in the order `nextIndex` names them (input order when absent), and returns the results in
 * input order whatever the order of starting.
 *
 * It never stops early: every index `nextIndex` gives is worked, whatever an earlier one answered. A caller that wants a failure to
 * stop the rest makes `nextIndex` run out (`forEachBounded` does); one that wants the rest to go on catches the failure inside
 * `work`, since a `work` that rejects ends its lane and rejects the run.
 */
export async function mapBounded<T, R> (
  items: readonly T[],
  limit: number,
  work: (item: T, index: number) => Promise<R>,
  nextIndex: () => number | undefined = inputOrder(items.length),
  more?: WiderLanes
): Promise<R[]> {
  const results: R[] = new Array<R>(items.length)
  const lane = async (): Promise<void> => {
    for (let index = nextIndex(); index !== undefined; index = nextIndex()) results[index] = await work(items[index] as T, index)
  }
  const first = Array.from({ length: Math.min(limit, items.length) }, lane)
  // The extra lanes start when `more.when` settles, or find nothing left once the first ones are through.
  const extra = more === undefined ? [] : Array.from({ length: more.lanes }, async () => { await Promise.race([more.when, Promise.all(first)]); await lane() })
  await Promise.all([...first, ...extra])
  return results
}
