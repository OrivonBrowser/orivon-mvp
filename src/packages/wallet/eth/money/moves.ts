// A move as the browser hands it, read into what Ethereum does of it: a transfer of a listed asset, or a call with the most gas its signature may carry. A deposit
// is a coin's that carries a memo in its own payment; Ether's goes to a router as a call. Pure.
import { STEP_GAS_LIMIT } from '../../../../payments/fees.js'
import { parseAddress, toChecksumAddress } from '../../../../wallet/sign-payloads/eth-address.js'
import { Refusal } from '../crypto.js'
import { ethAsset } from './assets.js'
import type { EthAsset } from './assets.js'
import { record, unitsOf, WORDS } from './reads.js'

const MAX_DATA_BYTES = 65_536
const HEX_DATA = /^0x(?:[0-9a-fA-F]{2})*$/

export type EthMove =
  | { readonly kind: 'transfer', readonly asset: EthAsset, readonly to: string | undefined, readonly amount: bigint | undefined }
  | { readonly kind: 'call', readonly to: string, readonly data: Uint8Array, readonly value: bigint, readonly gas: bigint }

const bad = (words: string): never => { throw new Refusal('bad-arguments', words) }

function addressOf (value: unknown): string {
  const bytes = parseAddress(value)
  return bytes === null ? bad(WORDS.payee) : toChecksumAddress(bytes)
}

function dataOf (value: unknown): Uint8Array {
  if (value === undefined) return new Uint8Array()
  if (typeof value !== 'string' || !HEX_DATA.test(value) || value.length > 2 + 2 * MAX_DATA_BYTES) return bad('the data of the transaction cannot be read')
  return Uint8Array.from({ length: (value.length - 2) / 2 }, (_, at) => Number.parseInt(value.slice(2 + 2 * at, 4 + 2 * at), 16))
}

/** `data` is `0x` hex; `amount`, `value` and `gas` are decimal text, the first two in base units. */
export function moveOf (value: unknown): EthMove {
  const move = record(value)
  if (move?.['kind'] === 'transfer') {
    const asset = ethAsset(move['asset']) ?? bad('this coin does not move that asset')
    return { kind: 'transfer', asset, to: move['to'] === undefined ? undefined : addressOf(move['to']), amount: move['amount'] === undefined ? undefined : unitsOf(move['amount']) ?? bad('the amount cannot be read') }
  }
  if (move?.['kind'] === 'call') {
    const gas = move['gas'] === undefined ? STEP_GAS_LIMIT : unitsOf(move['gas']) ?? bad('the gas cannot be read')
    if (gas === 0n || gas > STEP_GAS_LIMIT) return bad('the transaction asks for more gas than a payment step needs')
    return { kind: 'call', to: addressOf(move['to']), data: dataOf(move['data']), value: move['value'] === undefined ? 0n : unitsOf(move['value']) ?? bad('the value cannot be read'), gas }
  }
  return bad('this coin makes no payment of this kind')
}
