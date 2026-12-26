// What Helios's errors mean for a resolution. It throws plain Errors whose
// text is all there is to go on; the strings matched here are the ones Helios
// 0.12.0 says, which the opt-in live tests (tests/live-ens.test.ts,
// tests/live-clock.test.ts) check against the real servers on every bump.

import { ResolutionError } from '../../../../protocols/resolution/records.js'
import { MAX_HEAD_AGE_MS } from './older-head.js'
import type { LightClientState } from './protocol.js'

/** Anchored at both ends: Helios quotes RPC error text inside other messages, and that text must never read as revert data. */
const REVERT = /^(?:Error: )?execution reverted:?\s*(?:0x)?([0-9a-f]*)\s*$/i
const FAILED_PROOF = /invalid (?:storage |account |code )?proof|proof (?:mismatch|verification failed)|invalid (?:block|header|state root)/i
const OUT_OF_SYNC = /out of sync/i
/** Helios's whole sync failure for an update signed in a slot this computer's clock has not reached, nothing quoted around it. */
const CLOCK_BEHIND = /^(?:Error: )?(?:sync failed: )?invalid timestamp\s*$/i
/** Helios's whole failure for a newest block older than its clock allows, nothing quoted around it; the number is how many seconds old the block is. */
const HEAD_TOO_OLD = /^(?:Error: )?(?:sync failed: )?out of sync: (\d+) seconds behind\s*$/i

/**
 * A revert becomes the `{ code: 3, data }` shape viem reads revert data from,
 * so a CCIP-Read OffchainLookup and the Universal Resolver's own errors are
 * recognised. A proof that failed is `unverifiable`: something lied. Falling
 * behind the chain is `not-synced`. Anything else is rethrown as it came.
 */
export function heliosError (error: unknown): unknown {
  const message = error instanceof Error ? error.message : String(error)
  const revert = REVERT.exec(message)
  if (revert !== null) return Object.assign(new Error('execution reverted'), { code: 3, data: `0x${revert[1]!.toLowerCase()}` })
  if (FAILED_PROOF.test(message)) return new ResolutionError('unverifiable', `the light client refused an answer: ${message}`, true)
  if (OUT_OF_SYNC.test(message)) return new ResolutionError('not-synced', message)
  return error
}

/** Whether Helios refused the sync because this computer's clock is behind the chain's. */
export function clockBehind (error: unknown): boolean {
  return CLOCK_BEHIND.test(error instanceof Error ? error.message : String(error))
}

/** How many seconds old Helios found the newest block, when it refused it as older than its clock allows: a clock that is ahead, or a server behind the chain. */
export function outOfSync (error: unknown): number | undefined {
  const match = HEAD_TOO_OLD.exec(error instanceof Error ? error.message : String(error))
  return match === null ? undefined : Number(match[1])
}

const RECEIPT_NOT_FOUND = /^(?:Error: )?receipt not found$/
/** What a transaction no block holds yet is to Helios: it asks the servers for the block of the transaction and the servers give none. */
const BLOCK_NOT_FOUND = /^(?:Error: )?block not found$/
/** Helios proves a block against the history its newest state keeps, which holds the hashes of the blocks before that state's own: the newest block is in no history yet, and one older than the history's length is in none any more. */
const OUTSIDE_HISTORY = /^(?:Error: )?block (\d+) is outside EIP-2935 ring buffer range \(latest: (\d+), buffer size: \d+\)$/

/**
 * Whether Helios's words say that a transaction, or its receipt, is in no block it follows yet: nothing holds the transaction (it is pending, or no server has its receipt), or its
 * block is the newest one Helios has proved or a newer one. A later read gives the answer, unlike a block too old for the history Helios keeps, which no later read proves, and unlike any
 * failure of a proof. Each wording is Helios 0.12.0's whole message, nothing quoted around it, as `tests/live-receipt.test.ts` checks against the real servers.
 */
export function notYetInABlock (reason: string): boolean {
  if (RECEIPT_NOT_FOUND.test(reason) || BLOCK_NOT_FOUND.test(reason)) return true
  const outside = OUTSIDE_HISTORY.exec(reason)
  return outside !== null && BigInt(outside[1] as string) >= BigInt(outside[2] as string)
}

/** When the Beacon Chain began, in seconds since 1970: no block of it is older. */
const BEACON_GENESIS_S = 1_606_824_023

/** Whether Helios refused the sync because it was given no block at all: it then counts the age from 1970. */
export function noBlockGiven (error: unknown): boolean {
  const seconds = outOfSync(error)
  return seconds !== undefined && Date.now() / 1000 - seconds < BEACON_GENESIS_S
}

/** What the package's row says when every beacon server's longer answers stopped part way, though short ones arrive: a row keeps 80 characters, so it says what gets past it and no more. */
export const CUT_SHORT_REASON = 'this network cuts connections short: use a VPN or a tunnel'

/** What Settings and a .eth error page say when the light client was given no block. */
export const NO_BLOCK_REASON = 'no beacon server gave a block of the chain, so the light client has none to start from'

/** Whether Helios's words say that a transaction is in a block older than the history it proves blocks against: the servers gave it, and no later read proves it. */
export function tooOldToProve (reason: string): boolean {
  const outside = OUTSIDE_HISTORY.exec(reason)
  return outside !== null && BigInt(outside[1] as string) < BigInt(outside[2] as string)
}

/** Helios's failure when the consensus server answers 404 to the bootstrap request: the checkpoint it was given is not one that server starts a light client from. A 404 of any other request, and a failed request, are not it. */
const BOOTSTRAP_MISSING = /could not fetch bootstrap:.*status: 404/s

/** Whether Helios failed to start because the consensus server has no bootstrap for the checkpoint it was given. */
export function bootstrapMissing (error: unknown): boolean {
  return BOOTSTRAP_MISSING.test(error instanceof Error ? error.message : String(error))
}

/** Helios's failure when it could not get the bootstrap from the consensus server, for any reason: no other server is asked for it. */
const BOOTSTRAP_FETCH_FAILED = /could not fetch bootstrap/

/** Whether Helios failed to start because the consensus server did not give the bootstrap: an answer of 404 or any other, or none. */
export function bootstrapFetchFailed (error: unknown): boolean {
  return BOOTSTRAP_FETCH_FAILED.test(error instanceof Error ? error.message : String(error))
}

/** No checkpoint young enough to start a client from is at hand, and none could be fetched: a client started from an older one can be shown a fork that looks final. */
export class NoRecentCheckpoint extends Error {
  constructor (chain: string) {
    super(`no recent ${chain} checkpoint could be fetched`)
    this.name = 'NoRecentCheckpoint'
  }
}

/** What Settings and a .eth error page say when the clock stands in the way and the servers' time could not be used to allow for it. */
export const CLOCK_BEHIND_REASON = "this computer's clock is behind, so the chain's newest blocks look as if they come from the future. Setting the clock right, in the system's date and time settings, lets Helios start"

/** What Settings and a .eth error page say when the newest block looks too old and the servers' time could not be used to tell why. */
export const CLOCK_AHEAD_REASON = "the newest block looks too old by this computer's clock, which may be set ahead of the chain's. If it is, setting the clock right, in the system's date and time settings, lets Helios start"

/** What they say when the servers agree this computer's clock is right, so the old block is a server's. */
export function serverBehindReason (seconds: number): string {
  return `the newest block the servers gave is ${String(seconds)} seconds old, though this computer's clock agrees with theirs, so a server is behind the chain`
}

/** What they say when the first beacon server gives nothing and the newest block the others give is past what is accepted. Short: a package's row shows 80 characters, "it could not start: " among them. */
export function olderHeadReason (minutes: number): string {
  return `the servers' newest block is ${String(minutes)} minutes old, more than ${String(MAX_HEAD_AGE_MS / 60_000)}`
}

/** Why a read is not answered while the client is not synced. `olderThanAccepted`: the age in minutes of a block refused for it (`older-head.ts`). */
export function notSyncedReason (state: LightClientState, olderThanAccepted: number | undefined): string {
  if (state.state !== 'failed') return olderThanAccepted === undefined ? 'Helios is still syncing; reload in a moment' : olderHeadReason(olderThanAccepted)
  const retry = state.retryAt === undefined ? '' : `; it tries again in ${String(Math.max(1, Math.ceil((state.retryAt - Date.now()) / 1000)))} s`
  return `Helios failed: ${state.reason}${retry}`
}

/** What a load waiting on the light client says while it syncs. Helios reports no progress, so the line claims none and counts no time: the screen ticks the step's own. */
export function syncWords (state: 'starting' | 'syncing'): string {
  return state === 'starting' ? 'Starting Helios, the Ethereum light client' : 'Helios is syncing with the Ethereum network'
}

/** Why the light client failed to start, as one of these words: what a bug report says in place of Helios's text. */
export const LIGHT_CLIENT_FAILURES = ['clock-behind', 'clock-ahead', 'wrong-date', 'certificate-refused', 'server-behind', 'no-block', 'wrong-chain', 'own-servers', 'bootstrap-missing', 'bootstrap-unfetched', 'cut-short', 'sync-timeout', 'proof-failed', 'other'] as const
export type LightClientFailure = typeof LIGHT_CLIENT_FAILURES[number]

/** `measuredLeadMs`: how far the servers said this computer's clock is behind theirs, when they were asked and could say. */
export function failureCode (error: unknown, measuredLeadMs: number | undefined, noMainnet: boolean): LightClientFailure {
  const message = error instanceof Error ? error.message : String(error)
  if (noMainnet) return 'wrong-chain'
  if (clockBehind(error)) return 'clock-behind'
  if (noBlockGiven(error)) return 'no-block'
  if (outOfSync(error) !== undefined) return measuredLeadMs === 0 ? 'server-behind' : 'clock-ahead'
  if (bootstrapMissing(error)) return 'bootstrap-missing'
  if (bootstrapFetchFailed(error)) return 'bootstrap-unfetched'
  if (/^syncing took longer than/.test(message)) return 'sync-timeout'
  return FAILED_PROOF.test(message) ? 'proof-failed' : 'other'
}
