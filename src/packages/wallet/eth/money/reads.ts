// What the money functions share: the handles they reach the node through, the reading of the answers, and the fee of a transaction built for a payment. An
// answer in another shape than the node's standard says is a node that could not answer, never a zero.
import type { CodeHandle, OrivonUse, StandardCode, UseOptions } from '../../../../contracts/index.js'
import type { EthFees } from '../../../../payments/fees.js'
import { ethFeesInBounds, MAX_ETH_FEE_PER_GAS } from '../../../../payments/fees.js'
import type { EthNetCall } from '../../../../wallet/eth/eth-code.js'
import type { MoneyRefusal } from '../../../../wallet/crypto.js'
import { Refusal } from '../crypto.js'

export const ETH_PRICE_CODE = 'ETH_PRICE_0_1'

/** Reads in flight at once: the browser lets 16 calls of a code run, and the rest would be refused. */
export const READ_WIDTH = 6

export const WORDS = {
  network: 'the wallet is not on the network of this payment',
  unread: 'the network could not be read',
  feeUnread: 'the network fee could not be read',
  feeHigh: 'the network asks a fee above what Orivon pays',
  feeShort: 'the paying address does not hold enough for this payment and its network fee',
  inputShort: 'the paying address does not hold enough of what this payment pays',
  payee: 'the payee is not an Ethereum address',
  lost: 'funds sent to this address could not be taken back'
} as const

/** A payment that cannot be priced or built, with why. */
export class MoneyRefused extends Refusal {
  constructor (readonly why: MoneyRefusal, words: string) { super('bad-arguments', words) }
}

const QUANTITY = /^0x[0-9a-fA-F]{1,64}$/
const UNITS = /^(?:0|[1-9][0-9]{0,77})$/
const UINT256_MAX = (1n << 256n) - 1n

export const record = (value: unknown): Record<string, unknown> | undefined => typeof value === 'object' && value !== null && !Array.isArray(value) && !(value instanceof Uint8Array) ? value as Record<string, unknown> : undefined

export const unavailable = (words: string = WORDS.unread): never => { throw new Refusal('unavailable', words) }

export const hexOf = (value: bigint): string => `0x${value.toString(16)}`

export function quantity (value: unknown): bigint {
  return typeof value === 'string' && QUANTITY.test(value) ? BigInt(value) : unavailable()
}

export function count (value: unknown): number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : unavailable()
}

/** Base units written in decimal, or undefined for any other text. */
export function unitsOf (value: unknown): bigint | undefined {
  if (typeof value !== 'string' || !UNITS.test(value)) return undefined
  const units = BigInt(value)
  return units <= UINT256_MAX ? units : undefined
}

export async function handleOf (use: OrivonUse, code: StandardCode, options?: UseOptions): Promise<CodeHandle> {
  return await use(code, options) ?? unavailable()
}

export async function callOf (handle: CodeHandle, fn: string, args: readonly unknown[]): Promise<unknown> {
  const call = handle[fn]
  return typeof call === 'function' ? await (call as (...given: unknown[]) => Promise<unknown>)(...args) : unavailable()
}

/**
 * The fees a payment is signed with: the node's tip, and a cap with room for the base fee to double before the block lands. Throws with the words of a fee that
 * could not be read, or that is above what Orivon pays.
 */
export async function paymentFees (net: EthNetCall): Promise<EthFees> {
  let fees: EthFees | null = null
  try {
    const [price, tip] = await Promise.all([net('gasPrice', []), net('maxPriorityFeePerGas', [])])
    const priority = quantity(tip)
    const base = quantity(price) > priority ? quantity(price) - priority : 0n
    fees = { maxFeePerGas: base * 2n + priority, maxPriorityFeePerGas: priority }
  } catch {
    fees = null
  }
  const high = fees !== null && fees.maxFeePerGas > MAX_ETH_FEE_PER_GAS
  if (!ethFeesInBounds(fees)) throw high ? new MoneyRefused('fee-too-high', WORDS.feeHigh) : new MoneyRefused('fee-unreadable', WORDS.feeUnread)
  return fees
}

/** The answer to a payment that cannot be made. A network that could not be read refuses nothing: it is thrown, and the browser takes the call as not answered. */
export function refusalOf (error: unknown): { readonly ok: false, readonly words: string, readonly reason: MoneyRefusal } {
  if (!(error instanceof Refusal) || error.words === undefined || error.reason === 'unavailable') throw error
  return { ok: false, words: error.words, reason: error instanceof MoneyRefused ? error.why : 'other' }
}

/** Runs `work` over `items`, at most `width` at a time, stopping at the first failure. */
export async function inPool<T, R> (items: readonly T[], width: number, work: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length)
  let next = 0
  let failed = false
  const lane = async (): Promise<void> => {
    while (!failed && next < items.length) {
      const at = next++
      try {
        out[at] = await work(items[at] as T)
      } catch (error) {
        failed = true
        throw error
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(width, items.length) }, lane))
  return out
}
