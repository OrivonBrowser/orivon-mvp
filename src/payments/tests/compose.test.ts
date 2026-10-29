import { describe, expect, it } from 'vitest'
import { composeRoutes, MAX_ROUTES } from '../compose.js'
import type { AssetRef, LegRequest, QuotedLeg } from '../types.js'
import { assetKey } from '../types.js'
import { ASK, BTC, ETH, hold, LN, NOW, pair, quoted, quoter, SUPPORTED, USDC } from './fixtures.js'

const base = { ask: ASK, supported: SUPPORTED, now: NOW }
const key = (request: LegRequest): string => `${assetKey(request.from)}>${assetKey(request.to)}:${request.amount}`

describe('quote requests do not depend on what the person holds', () => {
  it('asks the same requests whatever the holdings are', async () => {
    const run = async (holdings: ReturnType<typeof hold>[]) => {
      const uniswap = quoter('uniswap', [pair(ETH, USDC)])
      const boltz = quoter('boltz', [pair(LN, BTC)])
      await composeRoutes({ ...base, quoters: [uniswap, boltz], holdings })
      return [...uniswap.requests, ...boltz.requests].map(key)
    }
    const rich = await run([hold(ETH, 10n ** 20n), hold(LN, 10n ** 9n), hold(USDC, 10n ** 9n)])
    const poor = await run([])
    const other = await run([hold(BTC, 5n)])
    expect(rich.length).toBeGreaterThan(0)
    expect(poor).toEqual(rich)
    expect(other).toEqual(rich)
  })

  it('carries only the pair and the amount in a request', async () => {
    const seen = quoter('uniswap', [])
    await composeRoutes({ ...base, quoters: [seen], holdings: [hold(ETH, 1n)] })
    for (const request of seen.requests) expect(Object.keys(request).sort()).toEqual(['amount', 'from', 'to'])
  })
})

describe('amounts are integers walked back from the payee', () => {
  const PRICE: Record<string, bigint> = { 'LN_0_1:BTC': 60_000n, 'BTC_0_1:BTC': 60_000n, 'ETH_0_1:ETH': 2_000n, 'ETH_0_1:USDC': 1n }
  const DECIMALS: Record<string, number> = { 'LN_0_1:BTC': 8, 'BTC_0_1:BTC': 8, 'ETH_0_1:ETH': 18, 'ETH_0_1:USDC': 6 }
  const FEE_BPS = 30n
  const ceilDiv = (a: bigint, b: bigint): bigint => (a + b - 1n) / b
  const need = (request: LegRequest): bigint => {
    const f = assetKey(request.from)
    const t = assetKey(request.to)
    return ceilDiv(request.amount * PRICE[t]! * 10n ** BigInt(DECIMALS[f]!) * (10_000n + FEE_BPS), PRICE[f]! * 10n ** BigInt(DECIMALS[t]!) * 10_000n)
  }
  const forward = (from: AssetRef, to: AssetRef, input: bigint): bigint => (input * PRICE[assetKey(from)]! * 10n ** BigInt(DECIMALS[assetKey(to)]!) * 10_000n) / (PRICE[assetKey(to)]! * 10n ** BigInt(DECIMALS[assetKey(from)]!) * (10_000n + FEE_BPS))
  const priced = (request: LegRequest): QuotedLeg[] => [quoted(request, { input: need(request) })]

  it('a 3-leg route through 8-, 18- and 6-decimal assets delivers at least the asked amount', async () => {
    const result = await composeRoutes({
      ...base,
      quoters: [quoter('boltz', [pair(LN, BTC)], priced), quoter('thorchain', [pair(BTC, ETH)], priced), quoter('uniswap', [pair(ETH, USDC)], priced)],
      holdings: [hold(LN, 10n ** 9n)],
    })
    const three = result.routes.find((route) => route.legs.length === 3)
    expect(three).toBeDefined()
    let carried = three!.legs[0]!.input
    for (const one of three!.legs) carried = forward(one.from, one.to, carried)
    expect(carried).toBeGreaterThanOrEqual(25_000_000n)
    for (let i = 0; i + 1 < three!.legs.length; i++) expect(three!.legs[i]!.output).toBeGreaterThanOrEqual(three!.legs[i + 1]!.input)
    expect(three!.legs.at(-1)!.output).toBeGreaterThanOrEqual(25_000_000n)
  })

  it('reads the asked decimal in the accept asset decimals, exactly', async () => {
    const seen = quoter('uniswap', [])
    await composeRoutes({ ...base, ask: { ...ASK, accepts: [{ asset: USDC, amount: '9007199254740993.000001' }] }, quoters: [seen], holdings: [] })
    expect(seen.requests[0]?.amount).toBe(9007199254740993000001n)
  })

  it('refuses an amount below one base unit, a zero, a malformed one and one too large, and asks nothing for them', async () => {
    const seen = quoter('uniswap', [])
    const accepts = ['0.0000001', '0', 'abc', '1e3', '-1', `${'9'.repeat(40)}.0`].map((amount) => ({ asset: USDC, amount }))
    const result = await composeRoutes({ ...base, ask: { ...ASK, accepts: [accepts[0]!] }, quoters: [seen], holdings: [] })
    expect(result.refused.map((one) => one.reason)).toEqual(['too-precise'])
    for (const [index, reason] of [[1, 'zero'], [2, 'malformed'], [3, 'malformed'], [4, 'malformed'], [5, 'too-large']] as const) {
      const one = await composeRoutes({ ...base, ask: { ...ASK, accepts: [accepts[index]!] }, quoters: [seen], holdings: [] })
      expect(one.refused.map((entry) => entry.reason)).toEqual([reason])
    }
    expect(seen.requests).toEqual([])
  })

  it('refuses an accept whose asset has no known decimals', async () => {
    const result = await composeRoutes({ ...base, ask: { ...ASK, accepts: [{ asset: { code: 'XMR_0_1', asset: 'XMR' }, amount: '1' }] }, quoters: [quoter('x', [])], holdings: [] })
    expect(result.refused).toEqual([{ asset: { code: 'XMR_0_1', asset: 'XMR' }, reason: 'unsupported-asset' }])
  })
})

describe('every answer is checked, built-in or not', () => {
  const run = (answer: (request: LegRequest) => unknown[], holdings = [hold(ETH, 10n ** 20n)]) =>
    composeRoutes({ ...base, quoters: [quoter('uniswap', [pair(ETH, USDC)], answer)], holdings })

  it('keeps a good leg and attributes it to the quoter origin, not to the answer', async () => {
    const result = await run((request) => [{ ...quoted(request), provider: 'https://evil.example', facilitator: 'builtin:other' }])
    expect(result.routes).toHaveLength(1)
    expect(result.routes[0]?.legs[0]).toMatchObject({ provider: 'https://uniswap.example', facilitator: 'uniswap' })
    expect(Object.keys(result.routes[0]!.legs[0]!)).not.toContain('extra')
  })

  it('drops a leg for another pair, a smaller output, an expired quote and a mechanism the quoter did not declare', async () => {
    const result = await run((request) => [
      quoted({ ...request, from: BTC }),
      quoted(request, { output: request.amount - 1n }),
      quoted(request, { expiresAt: NOW }),
      quoted(request, { mechanism: 'bridge' }),
    ])
    expect(result.routes).toEqual([])
    expect(result.dropped).toMatchObject({ 'wrong-pair': 1, 'below-asked': 1, expired: 1, 'unknown-mechanism': 1 })
  })

  it('drops malformed values: zero or huge units, NaN times, unknown custody, text with control characters', async () => {
    const result = await run((request) => [
      quoted(request, { input: 0n }),
      quoted(request, { input: 2n ** 200n }),
      quoted(request, { expiresAt: Number.NaN }),
      quoted(request, { duration: { expected: 10, worst: 1 } }),
      quoted(request, { custody: 'trust-me' as never }),
      quoted(request, { ifItFails: 'ok\u202e evil' }),
      quoted(request, { input: 5 as never }),
      null,
      'x',
    ])
    expect(result.routes).toEqual([])
  })

  it('survives a quoter that throws, that answers a non-array, and an answer whose getter throws', async () => {
    const throwing = { ...quoter('a', []), quote: async () => { throw new Error('down') } }
    const notArray = { ...quoter('b', []), quote: async () => ({ not: 'an array' }) as never }
    const hostile = quoter('c', [pair(ETH, USDC)], () => [new Proxy({}, { get: () => { throw new Error('boom') } })])
    const result = await composeRoutes({ ...base, quoters: [throwing, notArray, hostile], holdings: [hold(ETH, 10n ** 20n)] })
    expect(result.routes).toEqual([])
    expect(result.dropped['quoter-failed']).toBeGreaterThan(0)
    expect(result.dropped.malformed).toBeGreaterThan(0)
  })

  it('trusts a quote for no longer than the lifetime limit', async () => {
    const result = await run((request) => [quoted(request, { expiresAt: NOW + 10 ** 12 })])
    expect(result.routes[0]?.expiresAt).toBe(NOW + 5 * 60_000)
  })

  it('expires a route with its earliest leg', async () => {
    const result = await composeRoutes({
      ...base,
      holdings: [hold(BTC, 10n ** 9n)],
      quoters: [
        quoter('thorchain', [pair(BTC, ETH)], (request) => [quoted(request, { expiresAt: NOW + 5_000 })]),
        quoter('uniswap', [pair(ETH, USDC)], (request) => [quoted(request, { expiresAt: NOW + 90_000 })]),
      ],
    })
    expect(result.routes[0]?.legs).toHaveLength(2)
    expect(result.routes[0]?.expiresAt).toBe(NOW + 5_000)
  })

  it('keeps at most legsPerAnswer legs of one answer, cheapest input first, and reads at most rawLegsPerAnswer', async () => {
    const result = await composeRoutes({
      ...base,
      holdings: [hold(ETH, 10n ** 20n)],
      quoters: [quoter('uniswap', [pair(ETH, USDC)], (request) => [9n, 3n, 7n, 5n].map((extra) => quoted(request, { input: request.amount + extra })))],
      limits: { legsPerAnswer: 2 },
    })
    expect(result.routes.map((one) => one.legs[0]?.input)).toEqual([25_000_003n, 25_000_005n])
    const flood = await composeRoutes({
      ...base,
      holdings: [hold(ETH, 10n ** 20n)],
      quoters: [quoter('uniswap', [pair(ETH, USDC)], (request) => Array.from({ length: 1000 }, (_, i) => quoted(request, { input: request.amount + BigInt(1000 - i) })))],
      limits: { rawLegsPerAnswer: 16, legsPerAnswer: 50 },
    })
    expect(flood.routes).toHaveLength(16)
  })
})

describe('bounds', () => {
  it('stops asking at the call cap and says so', async () => {
    const wide = quoter('uniswap', [pair(ETH, USDC), pair(BTC, ETH), pair(LN, BTC)])
    const result = await composeRoutes({ ...base, quoters: [wide], holdings: [hold(LN, 10n ** 9n)], limits: { maxQuoteCalls: 5 } })
    expect(result.calls).toBe(5)
    expect(result.capped).toBe(true)
    expect(wide.requests).toHaveLength(5)
  })

  it('never builds a route of more than three legs', async () => {
    const everything = quoter('any', SUPPORTED.flatMap((from) => SUPPORTED.map((to) => pair(from.asset, to.asset))))
    const result = await composeRoutes({ ...base, quoters: [everything], holdings: SUPPORTED.map((one) => hold(one.asset, 10n ** 20n)) })
    expect(Math.max(...result.routes.map((one) => one.legs.length))).toBeLessThanOrEqual(3)
  })

  it('keeps at most twenty routes, those the order puts first', async () => {
    const many = quoter('any', SUPPORTED.flatMap((from) => SUPPORTED.map((to) => pair(from.asset, to.asset))))
    const holdings = SUPPORTED.map((one) => hold(one.asset, 10n ** 20n))
    const all = await composeRoutes({ ...base, quoters: [many], holdings, limits: { maxQuoteCalls: 500, legsPerAnswer: 3 } })
    expect(all.routes.length).toBe(MAX_ROUTES)
    const reversed = await composeRoutes({ ...base, quoters: [many], holdings, limits: { maxQuoteCalls: 500, legsPerAnswer: 3 }, order: (a, b) => b.legs.length - a.legs.length || (a.id < b.id ? -1 : 1) })
    expect(reversed.routes[0]?.legs.length).toBe(3)
  })
})

describe('holdings are read after the quotes', () => {
  it('offers only routes the person can fund, from the asset the first leg consumes', async () => {
    const quoters = [quoter('uniswap', [pair(ETH, USDC), pair(USDC, USDC)], (request) => [quoted(request, { input: request.amount + 100n })])]
    const poor = await composeRoutes({ ...base, quoters, holdings: [hold(ETH, 99n + 25_000_000n)] })
    expect(poor.routes).toEqual([])
    const funded = await composeRoutes({ ...base, quoters, holdings: [hold(ETH, 25_000_100n)] })
    expect(funded.routes).toHaveLength(1)
    expect(funded.routes[0]?.paymentType).toBe('ethereum')
  })

  it('types the route by the funds that leave, not by the accept', async () => {
    const result = await composeRoutes({
      ...base,
      ask: { ...ASK, accepts: [{ asset: LN, amount: '0.001' }] },
      quoters: [quoter('swap', [pair(ETH, LN)])],
      holdings: [hold(ETH, 10n ** 20n)],
    })
    expect(result.routes[0]?.paymentType).toBe('ethereum')
  })

  it('ignores holdings of a network it has no rules for', async () => {
    const xmr: AssetRef = { code: 'XMR_0_1', asset: 'XMR' }
    const result = await composeRoutes({
      ...base,
      supported: [...SUPPORTED, { asset: xmr, decimals: 12 }],
      quoters: [quoter('swap', [pair(xmr, USDC)])],
      holdings: [hold(xmr, 10n ** 20n)],
    })
    expect(result.routes).toEqual([])
  })
})

describe('a quoter that does not answer', () => {
  it('is cut off by the abort signal and the rest of the ask still completes', async () => {
    const hung = { ...quoter('hung', []), quote: () => new Promise<never>(() => {}) }
    const good = quoter('uniswap', [pair(ETH, USDC)])
    const controller = new AbortController()
    const pending = composeRoutes({ ...base, quoters: [hung, good], holdings: [hold(ETH, 10n ** 20n)], signal: controller.signal })
    controller.abort()
    const result = await pending
    expect(result.dropped['quoter-failed']).toBeGreaterThan(0)
  })

  it('asks a duplicated supported asset once', async () => {
    const seen = quoter('uniswap', [])
    await composeRoutes({ ...base, supported: [...SUPPORTED, ...SUPPORTED], quoters: [seen], holdings: [] })
    expect(seen.requests).toHaveLength(SUPPORTED.length)
  })
})

describe('an already-aborted ask', () => {
  it('leaves no unhandled rejection from a quoter that rejects on the aborted signal', async () => {
    const seen: unknown[] = []
    const listener = (reason: unknown): void => void seen.push(reason)
    process.on('unhandledRejection', listener)
    try {
      const controller = new AbortController()
      controller.abort()
      const rejecting = { ...quoter('fetchy', []), quote: (_request: LegRequest, signal?: AbortSignal) => (signal?.aborted ? Promise.reject(new Error('AbortError')) : Promise.resolve([])) }
      await composeRoutes({ ...base, quoters: [rejecting], holdings: [], signal: controller.signal })
      await new Promise((resolve) => setTimeout(resolve, 20))
    } finally {
      process.off('unhandledRejection', listener)
    }
    expect(seen).toEqual([])
  })
})

describe('quoters that declare the pairs they serve', () => {
  it('never asks a quoter a pair it does not serve, and asks the same whatever the holdings', async () => {
    const run = async (holdings: ReturnType<typeof hold>[]) => {
      const boltz = { ...quoter('boltz', [pair(LN, BTC)]), serves: (from: AssetRef, to: AssetRef) => assetKey(from) === assetKey(LN) && assetKey(to) === assetKey(BTC) }
      await composeRoutes({ ...base, ask: { ...ASK, accepts: [{ asset: BTC, amount: '0.001' }] }, quoters: [boltz], holdings })
      return boltz.requests.map(key)
    }
    const rich = await run([hold(LN, 10n ** 9n)])
    expect(rich.length).toBeGreaterThan(0)
    for (const asked of rich) expect(asked.startsWith(`${assetKey(LN)}>${assetKey(BTC)}:`)).toBe(true)
    expect(await run([])).toEqual(rich)
  })

  it('shares a short call budget across the accepts instead of spending it on the first', async () => {
    const seen = quoter('any', [])
    const accepts = [{ asset: USDC, amount: '1' }, { asset: ETH, amount: '1' }, { asset: BTC, amount: '1' }]
    await composeRoutes({ ...base, ask: { ...ASK, accepts }, quoters: [seen], holdings: [], limits: { maxQuoteCalls: 6 } })
    expect(new Set(seen.requests.map((request) => assetKey(request.to)))).toEqual(new Set(accepts.map((one) => assetKey(one.asset))))
  })
})

describe('accepts that are not read', () => {
  it('names an accept past the eighth and a repeated asset', async () => {
    const accepts = Array.from({ length: 9 }, () => ({ asset: USDC, amount: '1' }))
    const wide = [...Array.from({ length: 8 }, (_, i) => ({ asset: { code: `ETH_0_1`, asset: `T${i}` }, amount: '1' })), { asset: BTC, amount: '1' }]
    const dup = await composeRoutes({ ...base, ask: { ...ASK, accepts }, quoters: [], holdings: [] })
    expect(dup.refused.filter((one) => one.reason === 'duplicate')).toHaveLength(7)
    const many = await composeRoutes({ ...base, ask: { ...ASK, accepts: wide }, quoters: [], holdings: [] })
    expect(many.refused.filter((one) => one.reason === 'too-many')).toEqual([{ asset: BTC, reason: 'too-many' }])
  })
})

