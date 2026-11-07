// The calls a principal may make on one code in a while: a bucket per key that holds a number of calls and refills at a steady rate.
// The router chooses the key (who is metered, and by what) and asks `take` once per call.

import { ETHFS_PRINCIPAL } from '../../broker/policy/principal.js'

/** A principal's bucket on one code holds this many calls, and gains `REFILL_PER_SECOND` a second. */
export const BUCKET_CAPACITY = 64
export const REFILL_PER_SECOND = 8
/** Codes whose bucket holds more: a page that lists sites asks the Web3 Score about some sixty of them on one load. */
const BURST_BY_CODE: Readonly<Record<string, number>> = { WEB3_SCORE_0_1: 128 }

/** What a bucket holds and how fast it refills; a refill left out is `REFILL_PER_SECOND`. */
interface Allowance { readonly burst: number, readonly perSecond?: number }

/**
 * Codes whose bucket is larger for the browser's own calls, which a page never makes. The browser reads a site from a source that runs as a page one
 * 1 MiB chunk at a time, so one load of a few hundred files or of a file of a few hundred MiB must not stop midway; reading one EthFS file or planning a
 * folder of them asks the Ethereum node for each of its hundred data contracts. The Swarm node reads Gnosis Chain's
 * history window after window, one call at a time, as fast as the light client answers (a read of its state in 40 to 330 ms, so at most about 25 calls a second; the
 * refill is 64 a second and the burst 256), and a refusal makes it narrow its window and ask again. A page that asks for the same code keeps the default.
 */
const INTERNAL_BY_CODE: Readonly<Record<string, Allowance>> = {
  DATA_GATHERING_0_1: { burst: 1024 },
  GNOSIS_NET_0_1: { burst: 256, perSecond: 64 },
  // A payment reads the coins at each address it may spend from (the paying address, its change address and at most 100 the wallet took for refunds, 102) on the paying
  // site's bucket: once for the sheet, once more when Pay plans the routes again because the quote ran short, and once for the executor, 3 x 102 reads and some to spare.
  // The calls in flight are limited apart, to `USE_LIMITS.inFlightPerCode` for each internal principal and code, whichever site they serve.
  // The code of the module, which its `BTC_NET_0_1_READONLY` profile shares.
  BTC_NET_0_1: { burst: 384 }
}

/** A larger allowance for one internal caller's code: EthFS reads a whole folder's chunks to plan a write. */
const INTERNAL_BY_CALLER: Readonly<Record<string, Readonly<Record<string, Allowance>>>> = { [ETHFS_PRINCIPAL]: { ETH_NET_0_1: { burst: 512 } } }

interface Bucket { tokens: number, at: number, capacity: number, perSecond: number }

export interface RateBuckets {
  /** Spends one call from the bucket of `key`, whose size depends on the module code and on whether the browser's own code asks, and which; false when it is empty. */
  take (key: string, moduleCode: string, internal: boolean, principal: string): boolean
}

export function createRateBuckets (now: () => number): RateBuckets {
  const buckets = new Map<string, Bucket>()

  function take (key: string, moduleCode: string, internal: boolean, principal: string): boolean {
    const time = now()
    const own = internal ? INTERNAL_BY_CALLER[principal]?.[moduleCode] ?? INTERNAL_BY_CODE[moduleCode] : undefined
    const capacity = own?.burst ?? BURST_BY_CODE[moduleCode] ?? BUCKET_CAPACITY
    const bucket = buckets.get(key) ?? { tokens: capacity, at: time, capacity, perSecond: own?.perSecond ?? REFILL_PER_SECOND }
    bucket.tokens = Math.min(bucket.capacity, bucket.tokens + Math.max(0, time - bucket.at) * bucket.perSecond / 1000)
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
      if (bucket.tokens + Math.max(0, time - bucket.at) * bucket.perSecond / 1000 >= bucket.capacity) buckets.delete(key)
    }
  }

  return { take }
}
