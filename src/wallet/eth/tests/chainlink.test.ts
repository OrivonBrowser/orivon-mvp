import { getAddress, keccak256, toBytes } from 'viem'
import { describe, expect, it } from 'vitest'
import { BTC_USD_FEED, ChainlinkError, ETH_USD_FEED, MAX_FEED_AGE_SECONDS, decodeLatestRoundData, encodeLatestRoundData, feedPrice, formatFeedAnswer } from '../chainlink.js'

const word = (value: bigint): string => value.toString(16).padStart(64, '0')
const round = (fields: { roundId?: bigint, answer?: bigint, startedAt?: bigint, updatedAt?: bigint, answeredInRound?: bigint } = {}): Uint8Array => {
  const roundId = fields.roundId ?? 129_127_208_515_966_896_489n
  const words = [roundId, fields.answer ?? 222_591_664_788n, fields.startedAt ?? 1_793_353_564n, fields.updatedAt ?? 1_793_353_583n, fields.answeredInRound ?? roundId]
  return Uint8Array.from(Buffer.from(words.map(word).join(''), 'hex'))
}
const NOW_MS = 1_793_353_600_000
const codeOf = (work: () => unknown): string => { try { work() } catch (error) { return error instanceof ChainlinkError ? error.reason : String(error) } return 'did not throw' }

describe('the call a Chainlink feed takes', () => {
  it('is latestRoundData(), whose selector is the first four bytes of the hash of its signature', () => {
    const selector = keccak256(toBytes('latestRoundData()')).slice(0, 10)
    expect(selector).toBe('0xfeaf968c')
    expect(Buffer.from(encodeLatestRoundData()).toString('hex')).toBe('feaf968c')
  })
})

describe('the feeds Orivon reads', () => {
  it('are the two USD proxies on Ethereum mainnet, in the checksummed spelling, each with eight decimals', () => {
    expect(ETH_USD_FEED).toMatchObject({ pair: 'ETH / USD', proxy: '0x5f4eC3Df9cbd43714FE2740f5E3616155c5b8419', decimals: 8 })
    expect(BTC_USD_FEED).toMatchObject({ pair: 'BTC / USD', proxy: '0xF4030086522a5bEEa4988F8cA5B36dbC97BeE88c', decimals: 8 })
    expect(getAddress(ETH_USD_FEED.proxy)).toBe(ETH_USD_FEED.proxy)
    expect(getAddress(BTC_USD_FEED.proxy)).toBe(BTC_USD_FEED.proxy)
  })
})

describe('the answer of latestRoundData', () => {
  it('is five words, read as the round, the answer, when the round started and was updated, and the round the answer was computed in', () => {
    expect(decodeLatestRoundData(round())).toEqual({ roundId: 129_127_208_515_966_896_489n, answer: 222_591_664_788n, startedAt: 1_793_353_564n, updatedAt: 1_793_353_583n, answeredInRound: 129_127_208_515_966_896_489n })
  })

  it('reads a mainnet answer taken from a node: 2225.91664788 dollars', () => {
    const taken = '0x000000000000000000000000000000000000000000000007000000000000896900000000000000000000000000000000000000000000000000000033d37f4294000000000000000000000000000000000000000000000000000000006ae4675c000000000000000000000000000000000000000000000000000000006ae4676f0000000000000000000000000000000000000000000000070000000000008969'
    expect(feedPrice(decodeLatestRoundData(Uint8Array.from(Buffer.from(taken.slice(2), 'hex'))), NOW_MS)).toEqual({ price: '2225.91664788', at: 1_793_353_583_000 })
  })

  it('is refused when it is empty, short, long or not bytes: a node with no contract at the address answers nothing', () => {
    expect(codeOf(() => decodeLatestRoundData(new Uint8Array()))).toBe('malformed')
    expect(codeOf(() => decodeLatestRoundData(round().subarray(0, 159)))).toBe('malformed')
    expect(codeOf(() => decodeLatestRoundData(Uint8Array.from([...round(), 0])))).toBe('malformed')
    expect(codeOf(() => decodeLatestRoundData('0x' as unknown as Uint8Array))).toBe('malformed')
  })

  it('is refused when a word does not fit the type the feed declares', () => {
    const tooWide = round()
    tooWide[0] = 1
    expect(codeOf(() => decodeLatestRoundData(tooWide))).toBe('malformed')
    const negative = round({ answer: (1n << 256n) - 1n })
    expect(decodeLatestRoundData(negative).answer).toBe(-1n)
  })
})

describe('a price from a round', () => {
  it('is the answer with the feed\'s eight decimals, as a decimal string without trailing zeros, and the time of the update in milliseconds', () => {
    expect(feedPrice(decodeLatestRoundData(round({ answer: 7_700_000_000_000n })), NOW_MS)).toEqual({ price: '77000', at: 1_793_353_583_000 })
    expect(feedPrice(decodeLatestRoundData(round({ answer: 7_700_050_000_000n })), NOW_MS).price).toBe('77000.5')
    expect(feedPrice(decodeLatestRoundData(round({ answer: 1n })), NOW_MS).price).toBe('0.00000001')
  })

  it('is refused when the answer is not above zero: a feed that failed answers zero or less', () => {
    expect(codeOf(() => feedPrice(decodeLatestRoundData(round({ answer: 0n })), NOW_MS))).toBe('nonpositive')
    expect(codeOf(() => feedPrice(decodeLatestRoundData(round({ answer: (1n << 256n) - 5n })), NOW_MS))).toBe('nonpositive')
  })

  it('is refused when it is implausibly large, so that no price is longer than the module allows', () => {
    expect(codeOf(() => feedPrice(decodeLatestRoundData(round({ answer: 10n ** 19n })), NOW_MS))).toBe('implausible')
    expect(feedPrice(decodeLatestRoundData(round({ answer: 10n ** 18n })), NOW_MS).price.length).toBeLessThanOrEqual(32)
  })

  it('is refused when the round was never completed or its answer was carried over from an earlier round', () => {
    expect(codeOf(() => feedPrice(decodeLatestRoundData(round({ updatedAt: 0n })), NOW_MS))).toBe('incomplete')
    expect(codeOf(() => feedPrice(decodeLatestRoundData(round({ roundId: 9n, answeredInRound: 8n })), NOW_MS))).toBe('stale')
  })

  it('is refused when the update is more than two hours old, and is read at the limit', () => {
    const updatedAt = 1_793_353_583n
    const atLimit = (Number(updatedAt) + MAX_FEED_AGE_SECONDS) * 1000
    expect(MAX_FEED_AGE_SECONDS).toBe(7200)
    expect(feedPrice(decodeLatestRoundData(round({ updatedAt })), atLimit).price).toBe('2225.91664788')
    expect(codeOf(() => feedPrice(decodeLatestRoundData(round({ updatedAt })), atLimit + 1000))).toBe('stale')
  })

  it('is refused when the update lies in the future by more than the clocks of a few minutes may differ', () => {
    const updatedAt = BigInt(NOW_MS / 1000)
    expect(feedPrice(decodeLatestRoundData(round({ updatedAt: updatedAt + 60n })), NOW_MS).at).toBe(Number(updatedAt + 60n) * 1000)
    expect(codeOf(() => feedPrice(decodeLatestRoundData(round({ updatedAt: updatedAt + 3600n })), NOW_MS))).toBe('future')
    expect(codeOf(() => feedPrice(decodeLatestRoundData(round({ updatedAt: (1n << 255n) })), NOW_MS))).toBe('future')
  })
})

describe('an answer as dollars', () => {
  it('keeps every digit of a whole number of dollars and of cents', () => {
    expect(formatFeedAnswer(100_000_000n)).toBe('1')
    expect(formatFeedAnswer(123_456_789_012n)).toBe('1234.56789012')
    expect(formatFeedAnswer(5n)).toBe('0.00000005')
  })
})
