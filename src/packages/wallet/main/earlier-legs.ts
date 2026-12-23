// A direct transfer an earlier version ran in core, read into a leg of the wallet's own payment declaration. The signed bytes, the transaction id, the times and the
// phase are all on the stored leg and are written as they were; only the names of the chain, of the place in line and of what moves change (`held-names.ts`). A record
// that does not say the transfer of its own leg whole stays as it is written.
import type { PaymentCarry } from '../../../main/shipped-bundle/packet.js'
import { BTC_ASSET } from '../btc/money/assets.js'
import { ethAsset } from '../eth/money/assets.js'
import { WALLET_ADDRESS } from '../integration/declaration.js'
import { TRANSFER_DECLARATION_ID } from '../transfer/declaration.js'
import { chainNamesOf, renamedHeld } from './held-names.js'
import type { TransferMove } from './held-names.js'

export const EARLIER_PAYMENT_ID = 'builtin:direct-transfer'
export const EARLIER_EXECUTOR_ID = 'direct-transfer'
const EXECUTOR = 'facilitator-channel'
const ORIGIN = `https://${WALLET_ADDRESS}`
const ID = `${ORIGIN}#${TRANSFER_DECLARATION_ID}`

type Json = Record<string, unknown>
const object = (value: unknown): Json | undefined => typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Json : undefined

/** What the record was signed to move, as a transfer of the leg's asset; undefined when what a receipt must show is not that transfer. */
function moveOf (from: Json | undefined, held: Json): TransferMove | undefined {
  const expected = object(held['expected'])
  const asset = from?.['asset']
  if (expected === undefined || typeof asset !== 'string') return undefined
  const { kind, to, amount, token, ...more } = expected
  if (typeof to !== 'string' || typeof amount !== 'string' || Object.keys(more).length > 0) return undefined
  const move: TransferMove = { kind: 'transfer', asset, to, amount }
  if (from?.['code'] === 'BTC_0_1') return asset === BTC_ASSET && held['network'] === 'bitcoin' && kind === 'bitcoin' && token === undefined ? move : undefined
  const listed = from?.['code'] === 'ETH_0_1' ? ethAsset(asset) : undefined
  if (listed === undefined || held['network'] !== 'ethereum' || held['chainId'] !== listed.chainId) return undefined
  if (listed.token === undefined) return kind === 'ether' && token === undefined ? move : undefined
  return kind === 'token' && typeof token === 'string' && token.toLowerCase() === listed.token.contract.toLowerCase() ? move : undefined
}

function carry (leg: Record<string, unknown>): Record<string, unknown> | 'wait' {
  const quoted = object(leg['leg'])
  if (quoted === undefined || quoted['facilitator'] !== EARLIER_PAYMENT_ID) return leg
  const renamed: Json = { ...leg, leg: { ...quoted, facilitator: ID, provider: ORIGIN } }
  if (leg['held'] === undefined) {
    // Nothing is signed: the leg is quoted and prepared again.
    if (leg['state'] !== 'quoted' && leg['state'] !== 'awaiting-signature') return renamed
    const { prepared: _prepared, ...again } = renamed
    return { ...again, state: 'quoted' }
  }
  const held = object(leg['held'])
  if (held === undefined || held['executor'] !== EARLIER_EXECUTOR_ID) return 'wait'
  const move = moveOf(object(quoted['from']), held)
  const next = move === undefined ? undefined : renamedHeld(held, move)
  return next === undefined ? 'wait' : { ...renamed, held: { ...next, executor: EXECUTOR } }
}

/** The carry of the direct transfers of an earlier version. */
export const DIRECT_TRANSFER_PAYMENT_CARRY: PaymentCarry = {
  payment: EARLIER_PAYMENT_ID,
  declaration: TRANSFER_DECLARATION_ID,
  executor: EARLIER_EXECUTOR_ID,
  keepsUnread: true,
  leg: carry,
  earlier: chainNamesOf
}
