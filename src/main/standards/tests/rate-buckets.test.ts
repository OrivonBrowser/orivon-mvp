import { describe, expect, it } from 'vitest'
import { BUCKET_CAPACITY, createRateBuckets, REFILL_PER_SECOND } from '../rate-buckets.js'

const spend = (buckets: ReturnType<typeof createRateBuckets>, key: string, code: string, serving: boolean, times: number): number => {
  let taken = 0
  for (let n = 0; n < times; n++) if (buckets.take(key, code, serving)) taken += 1
  return taken
}

describe('the rate buckets', () => {
  it('give a principal on a code the default burst, and refill it at the default rate', () => {
    let now = 0
    const buckets = createRateBuckets(() => now)
    expect(spend(buckets, 'site', 'ETH_NET_0_1', false, BUCKET_CAPACITY + 10)).toBe(BUCKET_CAPACITY)
    now += 1000
    expect(spend(buckets, 'site', 'ETH_NET_0_1', false, 100)).toBe(REFILL_PER_SECOND)
  })

  it('give the browser\'s own reads of Gnosis Chain no allowance: the Swarm node\'s reads serve no request, so the router meters none of them (standard-router.test.ts pins it), and its code keeps the default', () => {
    const buckets = createRateBuckets(() => 0)
    expect(spend(buckets, 'internal:browser', 'GNOSIS_NET_0_1', true, 1000)).toBe(BUCKET_CAPACITY)
  })

  it('keep the default for a page that asks Gnosis Chain\'s code, which no allowance of the browser\'s own reaches', () => {
    const buckets = createRateBuckets(() => 0)
    expect(spend(buckets, 'site', 'GNOSIS_NET_0_1', false, 1000)).toBe(BUCKET_CAPACITY)
  })

  it('give a call that serves a request the allowance of its code, whoever makes it, and keep the default for the codes that have none', () => {
    const buckets = createRateBuckets(() => 0)
    expect(spend(buckets, 'internal:browser:eth', 'ETH_NET_0_1', true, 1000)).toBe(512)
    expect(spend(buckets, 'internal:browser:names', 'NAMES_0_1', true, 1000)).toBe(BUCKET_CAPACITY)
    expect(spend(buckets, 'internal:browser:data', 'DATA_GATHERING_0_1', true, 2000)).toBe(1024)
    expect(spend(buckets, 'internal:verifier', 'PROTOCOL_0_1', true, 2000)).toBe(1024)
  })

  it('keep the default for a page that asks Ethereum\'s node code, which no allowance of a served request reaches', () => {
    const buckets = createRateBuckets(() => 0)
    expect(spend(buckets, 'site', 'ETH_NET_0_1', false, 1000)).toBe(BUCKET_CAPACITY)
  })

  it('keep the default for a page that asks the code of an address scheme, which only the browser may ask', () => {
    const buckets = createRateBuckets(() => 0)
    expect(spend(buckets, 'site', 'PROTOCOL_0_1', false, 2000)).toBe(BUCKET_CAPACITY)
  })

  it('refill an allowance at the default rate, which is the only one any code has', () => {
    let now = 0
    const buckets = createRateBuckets(() => now)
    expect(spend(buckets, 'internal:browser', 'BTC_NET_0_1', true, 100_000)).toBe(384)
    now += 1000
    expect(spend(buckets, 'internal:browser', 'BTC_NET_0_1', true, 100_000)).toBe(REFILL_PER_SECOND)
  })
})
