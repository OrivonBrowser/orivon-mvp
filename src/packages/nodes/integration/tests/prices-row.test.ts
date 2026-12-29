// test:changed reads src/standards/
import { describe, expect, it, vi } from 'vitest'
import type { CodeHandle, IntegrationCallContext, IntegrationImplementation } from '../../../../contracts/index.js'
import { OFFICIAL_MODULES } from '../../../../standards/official/index.js'
import { createStandardRegistry } from '../../../../standards/registry.js'
import { BTC_USD_FEED, ETH_USD_FEED } from '../chainlink.js'
import { BTC_PRICE_CODE, ETHEREUM_CODE, ETH_PRICE_CODE } from '../declaration.js'
import { createPricesRows } from '../prices-row.js'

const NOW_MS = 1_793_353_600_000
const NOW_S = NOW_MS / 1000
const registry = createStandardRegistry(OFFICIAL_MODULES)

const word = (value: bigint): string => value.toString(16).padStart(64, '0')
const round = (answer: bigint, updatedAt = BigInt(NOW_S - 20), roundId = 7n): Uint8Array =>
  Uint8Array.from(Buffer.from([roundId, answer, updatedAt, updatedAt, roundId].map(word).join(''), 'hex'))
const data = (bytes: Uint8Array): { data: Uint8Array, revert: null, offchainLookup: null } => ({ data: bytes, revert: null, offchainLookup: null })

type Read = (...args: unknown[]) => Promise<unknown>

/** The prices row over an Ethereum node that answers each `call` with `answer`, recording how it was asked and which code was asked for. */
function rig (answer: Read = async () => data(round(222_591_664_788n)), found: 'node' | 'none' | 'no-call' = 'node') {
  const reads: unknown[][] = []
  const codes: string[] = []
  const read = vi.fn(async (...args: unknown[]) => { reads.push(args); return await answer(...args) })
  const use = (async (code: string): Promise<CodeHandle | null> => {
    codes.push(code)
    return found === 'none' ? null : found === 'no-call' ? ({} as CodeHandle) : ({ call: read } as unknown as CodeHandle)
  }) as unknown as IntegrationCallContext['use']
  const context: IntegrationCallContext = { depth: 1, deadlineAt: NOW_MS + 15_000, signal: new AbortController().signal, use, progress: () => {}, prove: () => {} }
  const rows = createPricesRows({ now: () => NOW_MS })
  const call = async (code: string, fn: string, ...args: unknown[]): Promise<unknown> => await (rows[code]?.[fn] as NonNullable<IntegrationImplementation[string]>)(context, ...args)
  return { call, reads, codes, rows }
}
const fails = async (promise: Promise<unknown>): Promise<boolean> => await promise.then(() => false, () => true)

describe('ETH_PRICE_0_1 and BTC_PRICE_0_1 from Chainlink', () => {
  it('provides the price function of each code, and nothing else', () => {
    const { rows } = rig()
    expect(Object.keys(rows).sort()).toEqual([BTC_PRICE_CODE, ETH_PRICE_CODE])
    for (const code of [ETH_PRICE_CODE, BTC_PRICE_CODE]) expect(Object.keys(rows[code] ?? {}).sort()).toEqual([...registry.functionsFor(code)].sort())
  })

  it('answers the price in dollars in the shape the module declares, from the feed of each coin, as one source', async () => {
    const eth = await rig().call(ETH_PRICE_CODE, 'price', 'USD')
    expect(eth).toEqual({ price: '2225.91664788', at: (NOW_S - 20) * 1000, sources: 1 })
    expect(registry.checkResult(ETH_PRICE_CODE, 'price', eth).ok).toBe(true)
    const btc = await rig(async () => data(round(7_700_050_000_000n))).call(BTC_PRICE_CODE, 'price', 'USD')
    expect(btc).toMatchObject({ price: '77000.5', sources: 1 })
    expect(registry.checkResult(BTC_PRICE_CODE, 'price', btc).ok).toBe(true)
  })

  it('reads the feed with one call of ETH_NET_0_1_READONLY made through the call it answers, and follows no offchain lookup', async () => {
    const { call, reads, codes } = rig()
    await call(ETH_PRICE_CODE, 'price', 'USD')
    await call(BTC_PRICE_CODE, 'price', 'USD')
    expect(codes).toEqual([ETHEREUM_CODE, ETHEREUM_CODE])
    expect(reads).toEqual([
      [{ to: ETH_USD_FEED.proxy, data: Uint8Array.from([0xfe, 0xaf, 0x96, 0x8c]) }, 'latest', { ccipRead: false }],
      [{ to: BTC_USD_FEED.proxy, data: Uint8Array.from([0xfe, 0xaf, 0x96, 0x8c]) }, 'latest', { ccipRead: false }]
    ])
  })

  it('answers dollars only: another currency is left to a provider that has one, and nothing is read for it', async () => {
    const { call, reads, codes } = rig()
    expect(await fails(call(ETH_PRICE_CODE, 'price', 'EUR'))).toBe(true)
    expect(await fails(call(BTC_PRICE_CODE, 'price', 'JPY'))).toBe(true)
    expect(reads).toEqual([])
    expect(codes).toEqual([])
  })

  it('fails for a price it cannot trust: no data, a revert, an old update, a failed feed, an answer of the wrong size', async () => {
    const answers: unknown[] = [
      { data: null, revert: new Uint8Array([1]), offchainLookup: null },
      { data: null, revert: null, offchainLookup: new Uint8Array([1]) },
      data(new Uint8Array()),
      data(round(222_591_664_788n, BigInt(NOW_S - 3 * 3600))),
      data(round(0n)),
      data(round(-5n + (1n << 256n))),
      data(round(222_591_664_788n).subarray(0, 128)),
      null
    ]
    for (const answer of answers) expect(await fails(rig(async () => answer).call(ETH_PRICE_CODE, 'price', 'USD'))).toBe(true)
  })

  it('fails when the Ethereum read fails, whatever it fails with, and when no Ethereum node answers', async () => {
    expect(await fails(rig(async () => { throw Object.assign(new Error('words'), { code: 'timeout' }) }).call(ETH_PRICE_CODE, 'price', 'USD'))).toBe(true)
    expect(await fails(rig(async () => { throw Object.assign(new Error('words'), { code: 'limit' }) }).call(ETH_PRICE_CODE, 'price', 'USD'))).toBe(true)
    expect(await fails(rig(async () => { throw new Error('boom') }).call(ETH_PRICE_CODE, 'price', 'USD'))).toBe(true)
    expect(await fails(rig(undefined, 'none').call(ETH_PRICE_CODE, 'price', 'USD'))).toBe(true)
    expect(await fails(rig(undefined, 'no-call').call(ETH_PRICE_CODE, 'price', 'USD'))).toBe(true)
  })
})
