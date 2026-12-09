// What a page is told when a log query is over what the browser can answer, when a transaction found its address held by an earlier request that still waits for the person, or when a
// server refused a signed transaction, in a closed set of words for a `limit` and for an `invalid`. The router gives every failure one wording per code so that a page never reads which provider
// failed or why; these are the few it passes on, because a page can act on them: by asking for fewer blocks, by trying again once the person has answered, or by sending the transaction again with
// what the refusal says was wrong. The words of an `unavailable` are no part of this set: the provider that failed says them (`failure-words.ts`).

/** The widest span of blocks a log query may cover. */
export const MAX_LOG_BLOCKS = 1024
/** The wording of the refusals of a log query that a caller may act on: a node's refusal says one of these, and `logRefusalWords` turns it into the words a page reads. */
export const LOG_RANGE_TOO_WIDE = 'the range is wider than'
/** A range inside the span limit whose logs cannot all be checked in the call's time, and one whose logs are more than an answer holds; both end in what a caller does about them. */
export const LOG_RANGE_TOO_SLOW = 'the logs of this range cannot be checked in time'
export const LOG_RANGE_TOO_LARGE = 'the logs of this range are more than one answer can hold'
export const ASK_SMALLER_RANGE = 'ask a smaller range of blocks'

/** A range of more blocks than a query may span. */
export const LOG_RANGE_WORDS = `a log query may span at most ${MAX_LOG_BLOCKS} blocks: ${ASK_SMALLER_RANGE}`
/** A range inside that span whose logs cannot all be checked in the time of the call. */
export const LOG_RANGE_SLOW_WORDS = `the logs of this range cannot be checked in time: ${ASK_SMALLER_RANGE}`
/** A range whose logs are more than one answer holds. */
export const LOG_RANGE_LARGE_WORDS = `the logs of this range are more than one answer can hold: ${ASK_SMALLER_RANGE}`

/** A series that found its address held by an earlier request nobody has answered, or that the person's account is signing. It names no site and no tab: the page that asks must not learn which other page asked first, or where. */
export const ADDRESS_AWAITS_WORDS = 'an earlier request from this address has not ended yet: it is waiting for the person\'s answer, or their account is signing it'

const LIMIT_WORDS: ReadonlySet<string> = new Set([LOG_RANGE_WORDS, LOG_RANGE_SLOW_WORDS, LOG_RANGE_LARGE_WORDS, ADDRESS_AWAITS_WORDS])

/** The words a page reads for a log query the host refused for its range, or undefined for any other reason. */
export function logRefusalWords (reason: string): string | undefined {
  if (reason.includes(LOG_RANGE_TOO_WIDE)) return LOG_RANGE_WORDS
  if (reason.includes(LOG_RANGE_TOO_SLOW)) return LOG_RANGE_SLOW_WORDS
  if (reason.includes(LOG_RANGE_TOO_LARGE)) return LOG_RANGE_LARGE_WORDS
  return undefined
}

/** The words of a `limit` a provider raised, when they are exactly one of the closed set; any other message is the router's own wording of the code. */
export function pageLimitWords (error: unknown): string | undefined {
  const message = typeof error === 'object' && error !== null ? (error as { message?: unknown }).message : undefined
  return typeof message === 'string' && LIMIT_WORDS.has(message) ? message : undefined
}

/** What a read of a transaction or its receipt says when no block the light client follows holds the transaction yet: it is pending, or its block is newer than the newest one proved. The shim answers a page `null` for it, as a node does a transaction it has not seen. */
export const NOT_YET_WORDS = 'the transaction is not in a block this browser has checked yet'

/**
 * What a page is told of a signed transaction a server refused, one sentence per reason the provider that reads the refusal names (the package's `send-refusal.ts`; the type of its reason must be a key here, which the provider's own use of the table checks): what was wrong, in words that quote nothing of what the server said. They follow
 * "Transaction rejected:" in the page's error, so each begins with a lower-case word.
 */
export const SEND_REFUSAL_WORDS = {
  underpriced: 'its fee is below what the server takes now',
  'fee-below-base': 'its fee cap is below the base fee of the current block',
  'fee-too-high': 'its fee is more than the server lets one transaction cost',
  'insufficient-funds': 'the balance does not cover its value and its fee',
  'intrinsic-gas': 'its gas limit is below the gas it costs before it runs',
  'gas-limit': 'its gas limit is above what a block holds',
  'invalid-sender': 'the server does not accept its sender or its signature',
  'chain-id': 'it names a different chain than the server\'s',
  'nonce-gap': 'its nonce is ahead of the account\'s next one',
  'nonce-used': 'another transaction has used its nonce',
  'tx-type': 'the server does not take this type of transaction',
  'rate-limited': 'the server is too busy to take it now',
  other: 'the server refused it'
} as const satisfies Readonly<Record<string, string>>

const INVALID_WORDS: ReadonlySet<string> = new Set(Object.values(SEND_REFUSAL_WORDS))

/** The words of an `invalid` a provider raised for a refused send, when they are exactly one of the closed set; any other message is the router's own wording of the code. */
export function pageInvalidWords (error: unknown): string | undefined {
  const message = typeof error === 'object' && error !== null ? (error as { message?: unknown }).message : undefined
  return typeof message === 'string' && INVALID_WORDS.has(message) ? message : undefined
}

const PROVIDER_WORDS: ReadonlySet<string> = new Set([LOG_RANGE_WORDS, LOG_RANGE_SLOW_WORDS, LOG_RANGE_LARGE_WORDS, ...INVALID_WORDS])

/** Whether `text` is exactly one of the closed words a provider may give for a log range or a refused send: the browser's own words, read as they are whoever gave them, so a page that acts on them reads them from an installed integration as from one the browser ships. */
export const isPageWords = (text: unknown): text is string => typeof text === 'string' && PROVIDER_WORDS.has(text)
