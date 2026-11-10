import { describe, expect, it } from 'vitest'
import {
  BATCH_STATES, DURATIONS, MAX_DEPTH, MIN_DEPTH, PROPAGATION_SECONDS, SIZES, amountWords, batchStateOf, bzzWords, daysLeftWords, effectiveBytes, fillOf,
  parseQuote, parseStamps, planWords, shortfallWords, sizeWords, stateWords, waitLeftSeconds, xdaiWords
} from '../storage-plan.js'
import type { Quote, Stamp } from '../storage-plan.js'

const BATCH = 'ab'.repeat(32)
const stamp = (over: Partial<Stamp> = {}): Stamp => ({ batchId: BATCH, usable: true, propagating: false, exists: true, depth: 20, bucketDepth: 16, utilization: 0, ttlSeconds: 30 * 86_400, ...over })
const quote = (over: Partial<Quote> = {}): Quote => ({ depth: 20, days: 30, amountPerChunk: 10n, planCostPlur: 20n * 10n ** 16n, settlementDepositPlur: 0n, walletAddress: `0x${'ab'.repeat(20)}`, walletBzzPlur: 50n * 10n ** 16n, walletXdaiWei: 10n ** 17n, bzzToAcquirePlur: 0n, gasReserveWei: 15n * 10n ** 15n, sufficientFunds: true, ...over })

describe('what a batch holds', () => {
  /** An independent count: the chance that no bucket of 65,536 passes `capacity`, from log-factorials, for `chunks` chunks. */
  function reaches (chunks: number, capacity: number): number {
    const lambda = chunks / 65_536
    let logFactorial = 0
    let within = 0
    for (let k = 0; k <= capacity; k += 1) {
      if (k > 0) logFactorial += Math.log(k)
      within += Math.exp(-lambda + k * Math.log(lambda) - logFactorial)
    }
    return within ** 65_536
  }

  it('is the size an upload reaches before one bucket is full, at a 95% chance', () => {
    for (const depth of [17, 18, 20, 22]) {
      const capacity = 2 ** (depth - 16)
      const chunks = effectiveBytes(depth) / 4096
      expect(reaches(chunks, capacity), `depth ${String(depth)} at ${String(chunks)} chunks`).toBeGreaterThan(0.949)
      expect(reaches(chunks * 1.01, capacity), `depth ${String(depth)} past it`).toBeLessThan(0.95)
    }
  })

  it('grows with the depth and never reaches the batch\'s whole size', () => {
    let last = 0
    for (let depth = MIN_DEPTH; depth <= MAX_DEPTH; depth += 1) {
      expect(effectiveBytes(depth)).toBeGreaterThan(last)
      expect(effectiveBytes(depth)).toBeLessThan(2 ** depth * 4096)
      last = effectiveBytes(depth)
    }
  })

  it('offers sizes of depths the node accepts, from small to large, and durations in days', () => {
    expect(SIZES.map((size) => size.depth)).toEqual([17, 18, 20, 22])
    expect(SIZES.every((size) => size.depth >= MIN_DEPTH && size.depth <= MAX_DEPTH)).toBe(true)
    expect(DURATIONS).toEqual([7, 30, 90, 180, 365])
  })
})

describe('words for sizes, amounts and times', () => {
  it('writes a size in the unit a person reads', () => {
    expect(sizeWords(500)).toBe('500 bytes')
    expect(sizeWords(4 * 1024)).toBe('4 KB')
    expect(sizeWords(Math.round(4.3 * 2 ** 20))).toBe('4.3 MB')
    expect(sizeWords(996 * 2 ** 20)).toBe('996 MB')
    expect(sizeWords(8.3 * 2 ** 30)).toBe('8.3 GB')
  })

  it('writes an amount to four decimals, and a smaller one as less than that', () => {
    expect(bzzWords(16n * 10n ** 14n)).toBe('0.16 xBZZ')
    expect(bzzWords(10n ** 16n)).toBe('1 xBZZ')
    expect(bzzWords(12_345_678_901_234_567n)).toBe('1.2346 xBZZ')
    expect(xdaiWords(15n * 10n ** 15n)).toBe('0.015 xDAI')
    expect(xdaiWords(10n ** 13n)).toBe('less than 0.0001 xDAI')
    expect(amountWords(0n, 18, 'xDAI')).toBe('0 xDAI')
  })

  it('says how long a batch lasts', () => {
    expect(daysLeftWords(30 * 86_400 + 5)).toBe('30 days left')
    expect(daysLeftWords(86_400)).toBe('1 day left')
    expect(daysLeftWords(3600)).toBe('less than a day left')
    expect(daysLeftWords(0)).toBe('none left')
    expect(daysLeftWords(-1)).toBe('no end in sight')
  })

  it('counts the seconds still to wait for a bought batch, down to none', () => {
    expect(PROPAGATION_SECONDS).toBe(70)
    expect(waitLeftSeconds(1_000, 1_000)).toBe(70)
    expect(waitLeftSeconds(1_000, 31_500)).toBe(40)
    expect(waitLeftSeconds(1_000, 71_000)).toBe(0)
    expect(waitLeftSeconds(1_000, 500_000)).toBe(0)
  })
})

describe('the quote', () => {
  const body = { depth: 20, days: 30, amountPerChunk: '500000', planCostPlur: '2000000000000000', settlementDepositPlur: '0', walletAddress: '0xABCDEFabcdef0123456789abcdef0123456789AB', walletBzzPlur: '3000000000000000', walletXdaiWei: '100000000000000000', bzzToAcquirePlur: '0', swapInputWei: '0', gasReserveWei: '15000000000000000', xdaiRequiredWei: '15000000000000000', xdaiToSendWei: '0', sufficientFunds: true }

  it('reads what the node answered', () => {
    expect(parseQuote(body)).toEqual({ depth: 20, days: 30, amountPerChunk: 500_000n, planCostPlur: 2_000_000_000_000_000n, settlementDepositPlur: 0n, walletAddress: '0xabcdefabcdef0123456789abcdef0123456789ab', walletBzzPlur: 3_000_000_000_000_000n, walletXdaiWei: 10n ** 17n, bzzToAcquirePlur: 0n, gasReserveWei: 15n * 10n ** 15n, sufficientFunds: true })
  })

  it('keeps a balance the node could not read as unknown, not as nothing', () => {
    expect(parseQuote({ ...body, walletBzzPlur: null, walletXdaiWei: null })).toMatchObject({ walletBzzPlur: null, walletXdaiWei: null })
  })

  it('reads nothing from an answer of another shape', () => {
    for (const bad of [null, 'x', 5, {}, { ...body, depth: 3 }, { ...body, depth: 25 }, { ...body, days: 0 }, { ...body, amountPerChunk: 5 }, { ...body, amountPerChunk: '-1' }, { ...body, planCostPlur: '1e9' }, { ...body, sufficientFunds: 'yes' }, { ...body, walletAddress: '0xabc' }, { ...body, settlementDepositPlur: undefined }, { ...body, walletBzzPlur: undefined }]) {
      expect(parseQuote(bad)).toBeUndefined()
    }
  })

  it('says what the wallet lacks, and nothing when it has enough or the node could not tell', () => {
    expect(shortfallWords(quote())).toBeUndefined()
    expect(shortfallWords(quote({ walletBzzPlur: 5n * 10n ** 16n }))).toBe('The wallet needs 15 xBZZ more.')
    expect(shortfallWords(quote({ walletBzzPlur: 0n, walletXdaiWei: 0n }))).toBe('The wallet needs 20 xBZZ and 0.015 xDAI for fees more.')
    expect(shortfallWords(quote({ walletBzzPlur: null, walletXdaiWei: null }))).toBeUndefined()
  })

  it('says what the plan holds, how long, and what it costs', () => {
    expect(planWords(quote({ depth: 20, days: 30 }))).toBe('996 MB for 30 days costs 20 xBZZ, and up to 0.015 xDAI in fees.')
  })
})

describe('a batch in the node\'s list', () => {
  const entry = { batchID: BATCH, utilization: 3, usable: true, propagating: false, label: '', depth: 20, amount: '100', bucketDepth: 16, blockNumber: 5, immutableFlag: true, exists: true, batchTTL: 2_592_000 }

  it('reads the fields it needs and drops an entry that lacks one', () => {
    expect(parseStamps({ stamps: [entry, { ...entry, batchID: 'xyz' }, { ...entry, depth: 'deep' }, { ...entry, depth: 16 }, { ...entry, depth: 33 }, null, 7, { ...entry, usable: 'yes' }, { ...entry, batchTTL: 1.5 }] })).toEqual([
      { batchId: BATCH, usable: true, propagating: false, exists: true, depth: 20, bucketDepth: 16, utilization: 3, ttlSeconds: 2_592_000 }
    ])
    expect(parseStamps(null)).toEqual([])
    expect(parseStamps({ stamps: 'no' })).toEqual([])
  })

  it('is waiting while the network learns of it, usable after, and rejected when waiting will not help', () => {
    expect(batchStateOf(stamp({ usable: false, propagating: true }))).toBe('waiting')
    expect(batchStateOf(stamp())).toBe('usable')
    expect(batchStateOf(stamp({ usable: false, propagating: false }))).toBe('rejected')
  })

  it('is nearly full from four fifths of the fullest bucket, and full when it is', () => {
    expect(fillOf(stamp({ depth: 20, utilization: 8 }))).toBe(0.5)
    expect(batchStateOf(stamp({ utilization: 12 }))).toBe('usable')
    expect(batchStateOf(stamp({ utilization: 13 }))).toBe('nearly-full')
    expect(batchStateOf(stamp({ utilization: 16 }))).toBe('full')
    expect(batchStateOf(stamp({ utilization: 99 }))).toBe('full')
  })

  it('is nearly expired inside three days, expired at none, and gone when the chain does not hold it', () => {
    expect(batchStateOf(stamp({ ttlSeconds: 3 * 86_400 }))).toBe('usable')
    expect(batchStateOf(stamp({ ttlSeconds: 3 * 86_400 - 1 }))).toBe('nearly-expired')
    expect(batchStateOf(stamp({ ttlSeconds: 0 }))).toBe('expired')
    expect(batchStateOf(stamp({ exists: false, ttlSeconds: -1 }))).toBe('expired')
    expect(batchStateOf(stamp({ ttlSeconds: -1 }))).toBe('usable')
  })

  it('names the more pressing state when two apply, and has a sentence for every state', () => {
    expect(batchStateOf(stamp({ utilization: 16, ttlSeconds: 100 }))).toBe('full')
    expect(batchStateOf(stamp({ usable: false, propagating: true, ttlSeconds: 0 }))).toBe('expired')
    for (const state of BATCH_STATES) expect(stateWords(state).length).toBeGreaterThan(10)
  })
})
