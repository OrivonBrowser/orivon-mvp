// The calls a principal may make on one code in a while: a bucket per key that holds a number of calls and refills at a steady rate.
// The router chooses the key (who is metered, and by what) and asks `take` once per call.

/** A principal's bucket on one code holds this many calls, and gains `REFILL_PER_SECOND` a second. */
export const BUCKET_CAPACITY = 64
export const REFILL_PER_SECOND = 8
/** Codes whose bucket holds more: a page that lists sites asks the Web3 Score about some sixty of them on one load. */
const BURST_BY_CODE: Readonly<Record<string, number>> = { WEB3_SCORE_0_1: 128 }
/**
 * Codes whose bucket holds more for the browser's own calls, which a page never makes: the browser reads a site from a source that runs as a page one
 * 1 MiB chunk at a time, so one load of a few hundred files or of a file of a few hundred MiB must not stop midway. A page that asks for the same code keeps the default.
 */
const INTERNAL_BURST_BY_CODE: Readonly<Record<string, number>> = { DATA_GATHERING_0_1: 1024 }

interface Bucket { tokens: number, at: number, capacity: number }

export interface RateBuckets {
  /** Spends one call from the bucket of `key`, whose size depends on the module code and on whether the browser's own code asks; false when it is empty. */
  take (key: string, moduleCode: string, internal: boolean): boolean
}

export function createRateBuckets (now: () => number): RateBuckets {
  const buckets = new Map<string, Bucket>()

  function take (key: string, moduleCode: string, internal: boolean): boolean {
    const time = now()
    const capacity = (internal ? INTERNAL_BURST_BY_CODE[moduleCode] : undefined) ?? BURST_BY_CODE[moduleCode] ?? BUCKET_CAPACITY
    const bucket = buckets.get(key) ?? { tokens: capacity, at: time, capacity }
    bucket.tokens = Math.min(bucket.capacity, bucket.tokens + Math.max(0, time - bucket.at) * REFILL_PER_SECOND / 1000)
    bucket.at = time
    if (bucket.tokens < 1) {
      buckets.set(key, bucket)
      return false
    }
    bucket.tokens -= 1
    buckets.set(key, bucket)
    if (buckets.size > 1024) sweep(time)
    return true
  }

  /** A bucket that has refilled completely is the same as no bucket. */
  function sweep (time: number): void {
    for (const [key, bucket] of buckets) {
      if (bucket.tokens + Math.max(0, time - bucket.at) * REFILL_PER_SECOND / 1000 >= bucket.capacity) buckets.delete(key)
    }
  }

  return { take }
}
