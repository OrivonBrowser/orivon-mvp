// What moves cost in Ether at the fee a payment is signed with: `fee` is what a sheet shows (a plain transfer's gas, the estimate of a token's), `reserve` the most
// the transactions may be signed for, which is what is kept back from the holding. A payee that holds code, or whose code cannot be read, is reserved at the cap of
// a transfer, since a contract can need more gas than an account.
import { ETHER_TRANSFER_GAS, gasLimitOf, TOKEN_TRANSFER_GAS_ESTIMATE, TOKEN_TRANSFER_GAS_LIMIT } from '../../../../payments/fees.js'
import type { MoneyRefusal } from '../../../../wallet/crypto.js'
import type { EthNetCall } from '../../../../wallet/eth/eth-code.js'
import type { ChainNodes } from '../chains.js'
import { chainOf } from '../crypto.js'
import { moveOf } from './moves.js'
import { paymentFees, refusalOf, WORDS } from './reads.js'

const MAX_MOVES = 64

export type CostAnswer = { readonly ok: true, readonly fee: string, readonly reserve: string } | { readonly ok: false, readonly words: string, readonly reason: MoneyRefusal }

async function etherReserve (net: EthNetCall, to: string | undefined): Promise<bigint> {
  const plain = gasLimitOf(ETHER_TRANSFER_GAS, TOKEN_TRANSFER_GAS_LIMIT)
  if (to === undefined) return plain
  const code = await net('getCode', [to, 'latest']).catch((): null => null)
  return code instanceof Uint8Array && code.length === 0 ? plain : TOKEN_TRANSFER_GAS_LIMIT
}

export async function costOf (nodes: (chainId?: number) => Promise<ChainNodes>, moves: unknown): Promise<CostAnswer> {
  try {
    const list = Array.isArray(moves) && moves.length > 0 && moves.length <= MAX_MOVES ? (moves as unknown[]).map(moveOf) : undefined
    if (list === undefined) return { ok: false, words: 'there is no payment to price', reason: 'other' }
    const paid = list.find((move) => move.kind === 'transfer')
    const { net } = await nodes(paid?.kind === 'transfer' ? paid.asset.chainId : undefined)
    const chainId = Number(await chainOf(net))
    if (list.some((move) => move.kind === 'transfer' && move.asset.chainId !== chainId)) return { ok: false, words: WORDS.network, reason: 'other' }
    const { maxFeePerGas } = await paymentFees(net)
    let shown = 0n
    let reserved = 0n
    for (const move of list) {
      if (move.kind === 'call') {
        shown += move.gas
        reserved += move.gas
      } else if (move.asset.token === undefined) {
        shown += ETHER_TRANSFER_GAS
        reserved += await etherReserve(net, move.to)
      } else {
        shown += TOKEN_TRANSFER_GAS_ESTIMATE
        reserved += TOKEN_TRANSFER_GAS_LIMIT
      }
    }
    return { ok: true, fee: (shown * maxFeePerGas).toString(), reserve: (reserved * maxFeePerGas).toString() }
  } catch (error) {
    return refusalOf(error)
  }
}
