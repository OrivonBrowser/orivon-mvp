// The calls a principal may make on one code in a while: a bucket per key that holds a number of calls and refills at a steady rate.
// The router chooses the key (who is metered, and by what) and asks `take` once per call.

import { ETHFS_PRINCIPAL } from '../../broker/policy/principal.js'

/** A principal's bucket on one code holds this many calls, and gains `REFILL_PER_SECOND` a second. */
export const BUCKET_CAPACITY = 64
export const REFILL_PER_SECOND = 8
/** Codes whose bucket holds more: a page that lists sites asks the Web3 Score about some sixty of them on one load. */
const BURST_BY_CODE: Readonly<Record<string, number>> = { WEB3_SCORE_0_1: 128 }

/** What a bucket holds: it refills at `REFILL_PER_SECOND`. */
interface Allowance { readonly burst: number }

/**
 * Codes whose bucket is larger for the browser's own calls, which a page never makes. The browser reads a site from a source that runs as a page one
 * 1 MiB chunk at a time, so one load of a few hundred files or of a file of a few hundred MiB must not stop midway; reading one EthFS file or planning a
 * folder of them asks the Ethereum node for each of its hundred data contracts. A page that asks for the same code keeps the default.
 * The Swarm node's reads of Gnosis Chain have no entry: they serve no request, so the router does not meter them (standard-router.ts, `meter`), and the
 * bounds on them are the calls in flight (`USE_LIMITS.inFlightPerCode`) and the node's own open calls (`MAX_OPEN_CHAIN_CALLS`, node-chain-answerer.ts).
 */
const INTERNAL_BY_CODE: Readonly<Record<string, Allowance>> = {
  DATA_GATHERING_0_1: { burst: 1024 },
  // The browser reads a page of an address scheme from the row that serves it one 1 MiB chunk at a time, as it reads a source that runs as a page.
  PROTOCOL_0_1: { burst: 1024 },
  // A payment reads the coins at each address it may spend from (the paying address, its change address and at most 100 the wallet took for refunds, 102) on the bucket of the
  // origin it serves (standard-router.ts, `meter`): the paying site's. A send made in the wallet page reads for its sheet and for planning again, when the quote ran short, on the
  // wallet page's origin, shared by the sends of the page, and for its executor on the origin its payer carries, which holds the send's token, so a send has a bucket of its
  // own for what it runs. 3 x 102 reads and some to spare.
  // The calls in flight are limited apart, to `USE_LIMITS.inFlightPerCode` for each internal principal and code, whichever site they serve.
  // The code of the module, which its `BTC_NET_0_1_READONLY` profile shares.
  BTC_NET_0_1: { burst: 384 }
}

/** A larger allowance for one internal caller's code: EthFS reads a whole folder's chunks to plan a write. */
const INTERNAL_BY_CALLER: Readonly<Record<string, Readonly<Record<string, Allowance>>>> = { [ETHFS_PRINCIPAL]: { ETH_NET_0_1: { burst: 512 } } }

interface Bucket { tokens: number, at: number, capacity: number }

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
