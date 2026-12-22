// The Ether a leg is reserved at plan time: the most gas its executor would ever sign for it, at the fee cap. The planner reserves this and an executor refuses, before any
// transaction of the leg, when what the address holds does not cover what it will sign, so a way to pay that was offered is refused at Pay for the fee only when the fee has
// risen past what was reserved, and nothing is paid for a step the rest cannot follow (a leg after the first is reserved above the fee read: `LATER_LEG_FEE_MARGIN_PERCENT`).
// Every figure of the rule is here and in `fees.ts`, and *provisional*: a season of real payments would settle the caps, and the owner may choose to reserve estimates read when
// the sheet opens instead, which changes this function and nothing that calls it.

import type { EthFees } from './fees.js'
import { APPROVAL_GAS, APPROVAL_GAS_LIMIT, DEPOSIT_GAS_LIMIT, ETHER_TRANSFER_GAS, gasLimitOf, STEP_GAS_LIMIT, SWAP_GAS_LIMIT, TOKEN_DEPOSIT_GAS, TOKEN_TRANSFER_GAS_LIMIT } from './fees.js'

/** The kinds of leg paid for in Ether, with what decides how much gas the executor may sign for them. */
export type GasLeg =
  /** A plain account is estimated at exactly the cost of a transfer; the code of a contract payee can cost up to the cap of a transfer. */
  | { readonly kind: 'ether-transfer', readonly payee: 'account' | 'contract' }
  | { readonly kind: 'token-transfer' }
  /** A swap: the router call and the `approvals` allowances before it (two at most, for a token paid in), none of which can be simulated before the ones ahead of it are mined. */
  | { readonly kind: 'swap', readonly approvals: number }
  /** An installed facilitator's leg: its transactions, each given up to the cap its quote states for it (`caps`, in signing order), else to the ceiling of a step. */
  | { readonly kind: 'steps', readonly count: number, readonly caps?: readonly bigint[] }
  | { readonly kind: 'router-deposit', readonly input: 'coin' | 'token' }

/** The most gas the executor of the leg signs, summed over its transactions. */
export function signingCap (leg: GasLeg): bigint {
  switch (leg.kind) {
    case 'ether-transfer': return leg.payee === 'account' ? gasLimitOf(ETHER_TRANSFER_GAS, TOKEN_TRANSFER_GAS_LIMIT) : TOKEN_TRANSFER_GAS_LIMIT
    case 'token-transfer': return TOKEN_TRANSFER_GAS_LIMIT
    case 'swap': return SWAP_GAS_LIMIT + BigInt(leg.approvals) * APPROVAL_GAS_LIMIT
    case 'steps': return Array.from({ length: leg.count }, (_, at) => leg.caps?.[at] ?? STEP_GAS_LIMIT).reduce((sum, cap) => sum + cap, 0n)
    case 'router-deposit': return leg.input === 'coin' ? DEPOSIT_GAS_LIMIT : TOKEN_DEPOSIT_GAS + APPROVAL_GAS
  }
}

/** Wei for the leg at the fee cap: what the planner reserves, and what its executor requires before it signs the first transaction. */
export const gasReserve = (leg: GasLeg, fees: EthFees): bigint => signingCap(leg) * fees.maxFeePerGas
