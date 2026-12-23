// The transaction of one move, every number chosen here and bounded: the nonce is the place the browser gave, the gas the node's estimate with a quarter more, the
// fee the node's tip and twice its base fee, and the address must hold what it will pay at that fee. It answers a `signTransaction` call of ETH_0_1 for `prepare`, or
// the words of why the move cannot be paid, with the reason the browser acts on; a network that cannot be read is an error. `place` null is refused: an Ethereum transaction is signed at a number.
import { ETHER_TRANSFER_GAS, gasLimitOf, TOKEN_TRANSFER_GAS_LIMIT } from '../../../../payments/fees.js'
import type { EthFees } from '../../../../payments/fees.js'
import type { EthNetCall } from '../../../../wallet/eth/eth-code.js'
import { encodeBalanceOf, encodeTransfer } from '../../../../wallet/eth/eth-token-calls.js'
import { isPinnedContract } from '../../../../wallet/eth/tokens.js'
import type { MoneyRefusal, PlainValue } from '../../../../wallet/crypto.js'
import { encodePlain } from '../../../../wallet/plain-wire.js'
import { parseAddress } from '../../../../wallet/sign-payloads/eth-address.js'
import type { ChainNodes } from '../chains.js'
import { chainOf, Refusal } from '../crypto.js'
import { moveOf } from './moves.js'
import type { EthMove } from './moves.js'
import { count, hexOf, paymentFees, quantity, record, refusalOf, WORDS } from './reads.js'

const MAX_TEXT = 262_144
const MIN_CALL_GAS = 21_000n
/** The least room, in percent of the base fee, a step's cap leaves above the fee of now: two full blocks in a row. *Provisional*: a season of real fees would settle it. */
const STEP_ROOM_PERCENT = 25n

export type BuildAnswer = { readonly ok: true, readonly operation: string, readonly fee: string } | { readonly ok: false, readonly words: string, readonly reason: MoneyRefusal }

const refuse = (words: string): never => { throw new Refusal('bad-arguments', words) }

interface Transfer {
  readonly to: string
  readonly value: bigint
  readonly data: Uint8Array
  /** The least and the most the node may estimate, and the words when it is outside them. */
  readonly floor: bigint
  readonly ceiling: bigint
  readonly tooMuch: string
  /** The token the move pays, whose balance must cover `amount`. */
  readonly token?: { readonly contract: string, readonly amount: bigint }
}

function transactionOf (move: EthMove): Transfer {
  if (move.kind === 'call') return { to: move.to, value: move.value, data: move.data, floor: MIN_CALL_GAS, ceiling: move.gas, tooMuch: 'the transaction asks for more gas than a payment step needs' }
  const payee = move.to ?? refuse(WORDS.payee)
  const amount = move.amount !== undefined && move.amount > 0n ? move.amount : refuse('the amount cannot be read')
  // The zero address and a token contract both lose what is sent there.
  if (parseAddress(payee)?.every((byte) => byte === 0) === true || isPinnedContract(payee)) return refuse(WORDS.lost)
  const bounds = { ceiling: TOKEN_TRANSFER_GAS_LIMIT, tooMuch: 'the payment asks for more gas than a transfer needs' }
  const contract = move.asset.token?.contract
  return contract === undefined
    ? { to: payee, value: amount, data: new Uint8Array(), floor: ETHER_TRANSFER_GAS, ...bounds }
    : { to: contract, value: 0n, data: encodeTransfer(payee, amount), floor: 1n, ...bounds, token: { contract, amount } }
}

async function tokenBalance (net: EthNetCall, token: string, owner: string): Promise<bigint> {
  const answer = record(await net('call', [{ to: token, data: encodeBalanceOf(owner) }, 'latest']))
  const data = answer?.['data']
  if (!(data instanceof Uint8Array) || data.length !== 32) throw new Refusal('unavailable', WORDS.unread)
  return data.reduce((sum, byte) => sum * 256n + BigInt(byte), 0n)
}

/**
 * The fee cap of a move. That of a payment is the whole of it, which the address must cover. A step may follow one that was sent, when the address holds what the steps cost at the fee they were begun
 * with: for a rise since, its cap is what the address can pay, while that leaves `STEP_ROOM_PERCENT` above the fee of now, so half again the base fee never stops it.
 */
function capOf (move: EthMove, fees: EthFees, gas: bigint, spare: bigint): bigint {
  const whole = fees.maxFeePerGas
  if (move.kind !== 'call' || spare >= gas * whole || spare <= 0n) return whole
  const base = (whole - fees.maxPriorityFeePerGas) / 2n
  const held = spare / gas
  return held * 100n >= base * (100n + STEP_ROOM_PERCENT) + fees.maxPriorityFeePerGas * 100n ? held : whole
}

export async function buildMove (nodes: (chainId?: number) => Promise<ChainNodes>, moveValue: unknown, from: unknown, place: unknown): Promise<BuildAnswer> {
  try {
    const move = moveOf(moveValue)
    const sender = record(from)?.['address']
    if (typeof sender !== 'string' || parseAddress(sender) === null) return { ok: false, words: 'the paying address cannot be read', reason: 'other' }
    if (typeof place !== 'number' || !Number.isSafeInteger(place) || place < 0) return { ok: false, words: 'the payment has no place in line', reason: 'other' }
    const made = transactionOf(move)
    const { net } = await nodes(move.kind === 'transfer' ? move.asset.chainId : undefined)
    const chainId = Number(await chainOf(net))
    if (move.kind === 'transfer' && move.asset.chainId !== chainId) return { ok: false, words: WORDS.network, reason: 'other' }
    const fees = await paymentFees(net)
    const estimate = BigInt(count(await net('estimateGas', [{ from: sender, to: made.to, ...(made.value === 0n ? {} : { value: hexOf(made.value) }), ...(made.data.length === 0 ? {} : { data: made.data }) }, 'latest'])))
    if (estimate < made.floor || estimate > made.ceiling) return { ok: false, words: made.tooMuch, reason: 'other' }
    const gas = gasLimitOf(estimate, made.ceiling)
    const [coin, held] = await Promise.all([
      net('getBalance', [sender, 'latest']).then(quantity),
      made.token === undefined ? Promise.resolve(0n) : tokenBalance(net, made.token.contract, sender)
    ])
    if (made.token !== undefined && held < made.token.amount) return { ok: false, words: WORDS.inputShort, reason: 'input-short' }
    const cap = capOf(move, fees, gas, coin - made.value)
    const fee = gas * cap
    if (coin < made.value + fee) return { ok: false, words: WORDS.feeShort, reason: 'fee-short' }
    const transaction: Record<string, PlainValue> = {
      from: sender,
      to: made.to,
      ...(made.value === 0n ? {} : { value: hexOf(made.value) }),
      ...(made.data.length === 0 ? {} : { data: made.data }),
      nonce: place,
      gas: Number(gas),
      maxFeePerGas: hexOf(cap),
      maxPriorityFeePerGas: hexOf(fees.maxPriorityFeePerGas),
      chainId
    }
    const operation = encodePlain({ name: 'signTransaction', args: [transaction] }, MAX_TEXT)
    return operation === null ? { ok: false, words: 'the transaction is too large to carry', reason: 'other' } : { ok: true, operation, fee: fee.toString() }
  } catch (error) {
    return refusalOf(error)
  }
}
