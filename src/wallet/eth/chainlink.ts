// Reading a price from a Chainlink feed: the call a feed's proxy takes, what it answers, and the checks that
// turn an answer into a price. Pure data and decisions: the call itself is made by whoever holds an Ethereum node.

import { bytesToHex, decodeFunctionResult, encodeFunctionData, hexToBytes, parseAbi } from 'viem'
import type { Address } from 'viem'

/** A USD price feed on Ethereum mainnet: the aggregator proxy that Chainlink publishes for the pair, which stays when the aggregator behind it is replaced. */
export interface UsdFeed {
  readonly pair: string
  readonly proxy: Address
  /** The proxy's `decimals()`, which is 8 for every USD pair. */
  readonly decimals: 8
}

// Chainlink's data feed list for Ethereum mainnet, data.chain.link/feeds/ethereum/mainnet/eth-usd: "ETH / USD", proxy address.
export const ETH_USD_FEED: UsdFeed = { pair: 'ETH / USD', proxy: '0x5f4eC3Df9cbd43714FE2740f5E3616155c5b8419', decimals: 8 }

// The same list, data.chain.link/feeds/ethereum/mainnet/btc-usd: "BTC / USD", proxy address.
export const BTC_USD_FEED: UsdFeed = { pair: 'BTC / USD', proxy: '0xF4030086522a5bEEa4988F8cA5B36dbC97BeE88c', decimals: 8 }

/** The oldest update read as a price: Chainlink's USD feeds update at least hourly. */
export const MAX_FEED_AGE_SECONDS = 2 * 60 * 60
/** How far ahead of this computer's clock an update may be dated before it is refused as not yet true. */
export const MAX_FEED_SKEW_SECONDS = 5 * 60
/** The largest answer read as a price (ten billion dollars), so that a price is never longer than a module allows. */
const MAX_ANSWER = 10n ** 18n

const aggregator = parseAbi(['function latestRoundData() view returns (uint80 roundId, int256 answer, uint256 startedAt, uint256 updatedAt, uint80 answeredInRound)'])
const ROUND_BYTES = 5 * 32
const UINT80 = 1n << 80n

export interface FeedRound {
  readonly roundId: bigint
  /** The price in the feed's decimals; zero or less when the feed failed. */
  readonly answer: bigint
  readonly startedAt: bigint
  /** Seconds since 1970 of the update. */
  readonly updatedAt: bigint
  readonly answeredInRound: bigint
}

export type FeedFailure = 'malformed' | 'nonpositive' | 'implausible' | 'incomplete' | 'stale' | 'future'

/** An answer that is not a price. `reason` says which rule it broke; nothing of it reaches a page. */
export class ChainlinkError extends Error {
  readonly reason: FeedFailure

  constructor (reason: FeedFailure, message: string) {
    super(message)
    this.name = 'ChainlinkError'
    this.reason = reason
  }
}

/** The data of a call to a feed's `latestRoundData()`. */
export function encodeLatestRoundData (): Uint8Array {
  return hexToBytes(encodeFunctionData({ abi: aggregator, functionName: 'latestRoundData' }))
}

/** The five words a feed answers with. Anything but exactly those is refused: a node with no contract at the address answers nothing. */
export function decodeLatestRoundData (data: Uint8Array): FeedRound {
  if (!(data instanceof Uint8Array) || data.byteLength !== ROUND_BYTES) throw new ChainlinkError('malformed', 'a feed answers five words')
  const [roundId, answer, startedAt, updatedAt, answeredInRound] = decodeFunctionResult({ abi: aggregator, functionName: 'latestRoundData', data: bytesToHex(data) })
  // The decoder reads a word whole whatever its declared width, so the two that are 80 bits wide are checked here.
  if (roundId >= UINT80 || answeredInRound >= UINT80) throw new ChainlinkError('malformed', 'a round number is 80 bits wide')
  return { roundId, answer, startedAt, updatedAt, answeredInRound }
}

/** `answer`, in a feed of eight decimals, as dollars: every digit, no trailing zeros. */
export function formatFeedAnswer (answer: bigint): string {
  const whole = answer / 10n ** 8n
  const fraction = (answer % 10n ** 8n).toString().padStart(8, '0').replace(/0+$/, '')
  return fraction === '' ? whole.toString() : `${whole.toString()}.${fraction}`
}

/** The price in `round` at the time `nowMs` (milliseconds since 1970), and the millisecond time of its update; throws when the round is not one to read a price from. */
export function feedPrice (round: FeedRound, nowMs: number): { readonly price: string, readonly at: number } {
  if (round.answer <= 0n) throw new ChainlinkError('nonpositive', 'the feed answers no price')
  if (round.answer > MAX_ANSWER) throw new ChainlinkError('implausible', 'the feed answers a price no coin has')
  if (round.updatedAt === 0n) throw new ChainlinkError('incomplete', 'the round was never completed')
  if (round.answeredInRound < round.roundId) throw new ChainlinkError('stale', 'the answer was carried over from an earlier round')
  const now = BigInt(Math.floor(nowMs / 1000))
  if (round.updatedAt > now + BigInt(MAX_FEED_SKEW_SECONDS)) throw new ChainlinkError('future', 'the update is dated after now')
  if (now - round.updatedAt > BigInt(MAX_FEED_AGE_SECONDS)) throw new ChainlinkError('stale', 'the update is older than two hours')
  return { price: formatFeedAnswer(round.answer), at: Number(round.updatedAt) * 1000 }
}
