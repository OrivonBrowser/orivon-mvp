// What a page is told when a log query is over what the browser can answer, when a name cannot be judged, when a lookup that follows no offchain gateway
// meets a name one answers, when the record a name holds is no account of the coin asked, when the node that keeps and announces its folders cannot do so, or when a
// transaction found its address held by an earlier request that still waits for the person, when a Bitcoin transaction names a hash type the wallet never signs, or when a server refused a signed transaction, in a closed set of words. The router gives every failure one wording per code so that a page never reads which provider failed or why; these are the few
// it passes on, because a page can act on them: by asking for fewer blocks, by telling the person why a name cannot be changed from here, by looking for the
// name another way, by showing the person the setting that lets the browser keep and announce a folder, by trying again once the person has answered, by building the transaction with a hash type the wallet signs, or by sending it again with what the refusal says was wrong.

import { CANNOT_FIND_RESOLVER, CANNOT_JUDGE_RESOLVER, CANNOT_READ_OWNER, CANNOT_READ_RESOLVER, V2_RESOLVER_REFUSES_OWNER } from '../../protocols/ens/manager-words.js'
import { OFFCHAIN_NOT_FOLLOWED } from '../../protocols/resolution/offchain-words.js'
import { RECORD_NOT_AN_ACCOUNT } from '../../protocols/resolution/pay-to-words.js'
import { HASH_TYPE_REFUSAL_WORDS } from '../../wallet/btc/psbt-inspect.js'
import { KEEP_PAGE_WORDS } from '../../protocols/verifier-host/keep-words.js'
import type { SendRefusalReason } from '../../protocols/verifier-host/light-client/send-refusal.js'
import { ASK_SMALLER_RANGE, LOG_RANGE_TOO_LARGE, LOG_RANGE_TOO_SLOW, LOG_RANGE_TOO_WIDE, MAX_LOG_BLOCKS } from '../../protocols/verifier-host/eth-rpc-params.js'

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

const UNAVAILABLE_WORDS: ReadonlySet<string> = new Set([NOT_YET_WORDS, CANNOT_JUDGE_RESOLVER, CANNOT_READ_RESOLVER, CANNOT_READ_OWNER, CANNOT_FIND_RESOLVER, V2_RESOLVER_REFUSES_OWNER, OFFCHAIN_NOT_FOLLOWED, RECORD_NOT_AN_ACCOUNT, HASH_TYPE_REFUSAL_WORDS, ...KEEP_PAGE_WORDS])

/** `words`, when they are exactly one sentence of the closed set a page may read for an `unavailable`; any other text, and any value that is no text, is undefined. */
export function pageUnavailableText (words: unknown): string | undefined {
  return typeof words === 'string' && UNAVAILABLE_WORDS.has(words) ? words : undefined
}

/** The words of an `unavailable` a provider raised, when they are exactly one of the closed set; any other message is the router's own wording of the code. */
export function pageUnavailableWords (error: unknown): string | undefined {
  return pageUnavailableText(typeof error === 'object' && error !== null ? (error as { message?: unknown }).message : undefined)
}

/**
 * What a page is told of a signed transaction a server refused, one sentence per reason `send-refusal.ts` names: what was wrong, in words that quote nothing of what the server said. They follow
 * "Transaction rejected:" in the page's error, so each begins with a lower-case word.
 */
export const SEND_REFUSAL_WORDS: Readonly<Record<SendRefusalReason, string>> = {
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
}

const INVALID_WORDS: ReadonlySet<string> = new Set(Object.values(SEND_REFUSAL_WORDS))

/** The words of an `invalid` a provider raised for a refused send, when they are exactly one of the closed set; any other message is the router's own wording of the code. */
export function pageInvalidWords (error: unknown): string | undefined {
  const message = typeof error === 'object' && error !== null ? (error as { message?: unknown }).message : undefined
  return typeof message === 'string' && INVALID_WORDS.has(message) ? message : undefined
}
