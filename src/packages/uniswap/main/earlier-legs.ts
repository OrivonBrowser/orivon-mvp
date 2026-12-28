// A Uniswap swap an earlier version ran in core, read into a leg of this package. The signed bytes, the nonce and the payout the person confirmed are all on the
// stored leg, so nothing else of the profile is read and nothing the page holds is needed: a signed swap is followed by the person's own receipt.
import type { PaymentCarry } from '../../../main/shipped-bundle/packet.js'
import { SWAP_DECLARATION_ID, UNISWAP_ADDRESS } from '../integration/declaration.js'

export const EARLIER_PAYMENT_ID = 'builtin:uniswap'
export const EARLIER_EXECUTOR_ID = 'uniswap'
const EXECUTOR = 'facilitator-channel'
const ORIGIN = `https://${UNISWAP_ADDRESS}`
const ID = `${ORIGIN}#${SWAP_DECLARATION_ID}`

type Json = Record<string, unknown>
const object = (value: unknown): Json | undefined => typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Json : undefined

function carry (leg: Record<string, unknown>): Record<string, unknown> | 'wait' {
  const quoted = object(leg['leg'])
  if (quoted === undefined || quoted['facilitator'] !== EARLIER_PAYMENT_ID) return leg
  const renamed: Json = { ...leg, leg: { ...quoted, facilitator: ID, provider: ORIGIN } }
  const held = object(leg['held'])
  if (held === undefined) {
    // Nothing is signed: the leg is quoted and prepared again, by the page. An allowance already sent stays on the leg, which holds its address until a block has it.
    if (leg['state'] !== 'quoted' && leg['state'] !== 'awaiting-signature') return renamed
    const { prepared: _prepared, ...again } = renamed
    return { ...again, state: 'quoted' }
  }
  if (held['executor'] !== EARLIER_EXECUTOR_ID) return leg
  return { ...renamed, held: { ...held, executor: EXECUTOR } }
}

/** The carry of the swaps of an earlier version. */
export const UNISWAP_PAYMENT_CARRY: PaymentCarry = {
  payment: EARLIER_PAYMENT_ID,
  declaration: SWAP_DECLARATION_ID,
  executor: EARLIER_EXECUTOR_ID,
  leg: carry
}
