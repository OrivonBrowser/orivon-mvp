// Turning what the light client answers (hexadecimal strings) into what ETH_NET_0_1 declares (integers, bytes), and what a
// page passes (integers, bytes) into what the host asks for (hexadecimal strings). A value that is not what it should be is
// `invalid`: the reply of a source is never trusted to have the module's shape.

import { fail } from '../../../broker/errors.js'

const HEX = /^0x(?:[0-9a-f]{2})*$/i
const QUANTITY = /^0x(?:0|[1-9a-f][0-9a-f]*)$/i

const wrong = (): never => { throw fail('invalid', 'the answer does not have the declared shape') }

export const quantity = (value: number): string => `0x${value.toString(16)}`

export const hexOf = (bytes: Uint8Array): string => `0x${Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')}`

export function record (value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : wrong()
}

export function list (value: unknown): unknown[] {
  return Array.isArray(value) ? value : wrong()
}

export function text (value: unknown): string {
  return typeof value === 'string' ? value : wrong()
}

/** A count, a block number or a gas amount: a quantity that fits an integer a page can hold. */
export function integer (value: unknown): number {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) return value
  if (typeof value !== 'string' || !QUANTITY.test(value)) return wrong()
  const parsed = BigInt(value)
  return parsed <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(parsed) : wrong()
}

export function bytes (value: unknown): Uint8Array {
  return typeof value === 'string' && HEX.test(value) ? Uint8Array.from(value.slice(2).match(/../g) ?? [], (pair) => parseInt(pair, 16)) : wrong()
}

/** A field a node leaves out or answers null is null. */
export function orNull<T> (value: unknown, read: (present: unknown) => T): T | null {
  return value === undefined || value === null ? null : read(value)
}

export const array = <T>(value: unknown, read: (item: unknown) => T): T[] => list(value).map(read)

/** A block lists its transactions by hash; a node may answer the whole transaction. */
export const transactionHash = (value: unknown): string => typeof value === 'string' ? value : text(record(value)['hash'])

export function log (value: unknown): Record<string, unknown> {
  const entry = record(value)
  return {
    address: text(entry['address']),
    topics: array(entry['topics'], text),
    data: bytes(entry['data']),
    blockNumber: integer(entry['blockNumber']),
    transactionHash: text(entry['transactionHash']),
    logIndex: integer(entry['logIndex']),
    removed: entry['removed'] === true
  }
}

/** A transaction a page passes, in the spelling the host checks: amounts of gas and the nonce as quantities, the data as hexadecimal. */
export function transactionParam (value: unknown): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [key, field] of Object.entries(record(value))) {
    if (field === undefined) continue
    out[key] = key === 'gas' || key === 'nonce' ? quantity(field as number) : key === 'data' ? hexOf(field as Uint8Array) : field
  }
  return out
}
