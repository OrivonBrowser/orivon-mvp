// A THORChain swap an earlier version ran in core, read into what a leg of this package keeps. The earlier record holds all of it
// (`held.swap`), so no other file of the profile is read. A leg this cannot read stays as it is written and is tried at the next start.
import { ALLOWANCE_SENT_FAILURE, ALLOWANCE_SENT_SUFFIX } from '../../../main/payments/executors/executor.js'
import type { PaymentCarry } from '../../../main/shipped-bundle/packet.js'
import { THORCHAIN_ADDRESS, SWAP_DECLARATION_ID } from '../integration/declaration.js'
import { readKeep, writeKeep } from '../integration/keep.js'
import { DEPOSIT_VALID_MS } from '../integration/swap-row.js'

export const EARLIER_PAYMENT_ID = 'builtin:thorchain'
export const EARLIER_EXECUTOR_ID = 'thorchain'
const EXECUTOR = 'facilitator-channel'
const ORIGIN = `https://${THORCHAIN_ADDRESS}`
const ID = `${ORIGIN}#${SWAP_DECLARATION_ID}`

type Json = Record<string, unknown>
const object = (value: unknown): Json | undefined => typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Json : undefined

/** The note of the swap as `status` reads it, or undefined when the earlier record does not say enough. */
function keepOf (swap: Json): string | undefined {
  const source = swap['source']
  const payout = object(swap['payout'])
  if (payout === undefined) return undefined
  const { chain, kind, destination, notation, token, minimum } = payout
  const deposit = object(swap['deposit'])
  const kept = writeKeep({
    source: source as 'BTC' | 'ETH',
    payout: { chain: chain as 'BTC' | 'ETH', kind: kind as 'bitcoin' | 'ether' | 'token', to: destination as string, asset: notation as string, ...(token === undefined ? {} : { token: token as string }), min: minimum as string },
    ...(deposit === undefined ? {} : { deposit: { vault: deposit['vault'] as string, asset: deposit['asset'] as string | null, amount: deposit['amount'] as string, router: deposit['router'] as string } })
  })
  return readKeep(kept) === null ? undefined : kept
}

/** What the leg must pay out: the payout the browser was following, where it goes and the least of it. */
function expectedOf (swap: Json): Json | undefined {
  const payout = object(swap['payout'])
  if (payout === undefined) return undefined
  const { kind, destination, token, minimum } = payout
  return { kind, to: destination, amount: minimum, ...(token === undefined ? {} : { token }) }
}

function carried (leg: Json, held: Json): Json | 'wait' {
  const swap = object(held['swap'])
  const keep = swap === undefined ? undefined : keepOf(swap)
  const expected = swap === undefined ? undefined : expectedOf(swap)
  if (swap === undefined || keep === undefined || expected === undefined) return 'wait'
  const { swap: _swap, ...rest } = held
  const next: Json = { ...rest, executor: EXECUTOR, keep, expected }

  // The deposit is in and only the payout is looked for: it was seen in a block, at a number the earlier version did not keep.
  if (swap['stage'] === 'swapping') return { ...leg, held: { ...next, depositMined: { block: 0, at: held['broadcastAt'] ?? held['signedAt'] } } }

  const signedAt = held['signedAt']
  if (typeof signedAt !== 'number') return 'wait'
  const unsent = held['phase'] === 'signed' && held['broadcastAt'] === undefined && held['intentAt'] === undefined
  const approval = object(swap['approval'])
  if (unsent && approval !== undefined) {
    // No coin was deposited. The allowance signed with the deposit may be with the network, so its nonce is held until the chain tells.
    const pending = { chainId: held['chainId'], from: held['from'], nonce: approval['nonce'], txid: approval['txid'], sentAt: signedAt }
    return { ...leg, state: 'failed', sent: 'allowance', pending, held: { ...next, phase: 'failed', failure: ALLOWANCE_SENT_FAILURE, sendBy: signedAt } }
  }
  // A deposit goes only while the vault it pays is one the operators named a short while ago.
  return { ...leg, held: { ...next, sendBy: signedAt + DEPOSIT_VALID_MS } }
}

/** The allowance of a deposit that ended unsent with the allowance in the network's hands, kept on the leg so that its number stays held until a block has it. */
function pendingAllowance (leg: Json, held: Json, swap: Json | undefined): Json {
  const approval = object(swap?.['approval'])
  const failure = held['failure']
  if (leg['pending'] !== undefined || approval === undefined || held['chainId'] === undefined || typeof failure !== 'string' || !failure.endsWith(ALLOWANCE_SENT_SUFFIX)) return {}
  return { sent: 'allowance', pending: { chainId: held['chainId'], from: held['from'], nonce: approval['nonce'], txid: approval['txid'], sentAt: held['broadcastAt'] ?? held['signedAt'] } }
}

function carry (leg: Record<string, unknown>): Record<string, unknown> | 'wait' {
  const quoted = object(leg['leg'])
  if (quoted === undefined || quoted['facilitator'] !== EARLIER_PAYMENT_ID) return leg
  const renamed: Json = { ...leg, leg: { ...quoted, facilitator: ID, provider: ORIGIN } }
  const held = object(leg['held'])
  if (held === undefined) {
    // Nothing is signed: the leg is quoted and prepared again, by the page.
    if (leg['state'] !== 'quoted' && leg['state'] !== 'awaiting-signature') return renamed
    const { prepared: _prepared, ...again } = renamed
    return { ...again, state: 'quoted' }
  }
  if (held['executor'] !== EARLIER_EXECUTOR_ID) return leg
  // A leg that ended has nothing left to read.
  if (leg['state'] === 'done' || leg['state'] === 'failed' || leg['state'] === 'refunded') {
    const { swap, ...rest } = held
    return { ...renamed, ...pendingAllowance(leg, held, object(swap)), held: { ...rest, executor: EXECUTOR } }
  }
  return carried(renamed, held)
}

/** The carry of the swaps of an earlier version. */
export const THORCHAIN_PAYMENT_CARRY: PaymentCarry = {
  payment: EARLIER_PAYMENT_ID,
  declaration: SWAP_DECLARATION_ID,
  executor: EARLIER_EXECUTOR_ID,
  leg: carry
}
