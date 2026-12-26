// The parameters of `window.ethereum`'s requests, read and held to their shapes. Everything here is what a page wrote: a shape it does not have is -32602.
import { invalidParams } from './eip1193-errors.js'

export const BLOCK_HASH = /^0x[0-9a-fA-F]{64}$/
export const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
export const NO_VALUE = (value: unknown): boolean => value === undefined || value === null

const ADDRESS = /^0x[0-9a-fA-F]{40}$/
export const HEX_BYTES = /^0x(?:[0-9a-fA-F]{2})*$/
export const QUANTITY = /^0x[0-9a-fA-F]{1,64}$/

export const isAddress = (value: unknown): value is string => typeof value === 'string' && ADDRESS.test(value)

/** Addresses are compared without case: a dApp may hold the checksummed form or the lower-case one. */
export const sameAddress = (left: string, right: string): boolean => left.toLowerCase() === right.toLowerCase()

export function bytesOfHex (text: string): Uint8Array {
  const bytes = new Uint8Array((text.length - 2) / 2)
  for (let index = 0; index < bytes.length; index += 1) bytes[index] = parseInt(text.slice(2 + index * 2, 4 + index * 2), 16)
  return bytes
}

export const hexOfBytes = (bytes: Uint8Array): string => `0x${Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')}`

export const hexOfNumber = (value: number): string => `0x${value.toString(16)}`

export function paramList (params: unknown, length: number): readonly unknown[] {
  if (!Array.isArray(params) || params.length !== length) throw invalidParams(`Expected ${String(length)} parameter${length === 1 ? '' : 's'}.`)
  return params as readonly unknown[]
}

export function addressParam (value: unknown, name: string): string {
  if (!isAddress(value)) throw invalidParams(`${name} must be an address.`)
  return value
}

export function whole (value: unknown, name: string): number {
  if (typeof value !== 'string' || !QUANTITY.test(value)) throw invalidParams(`${name} must be a hexadecimal quantity.`)
  const number = BigInt(value)
  if (number > BigInt(Number.MAX_SAFE_INTEGER)) throw invalidParams(`${name} is too large.`)
  return Number(number)
}

export function quantity (value: unknown, name: string): string {
  if (typeof value !== 'string' || !QUANTITY.test(value)) throw invalidParams(`${name} must be a hexadecimal quantity.`)
  return value
}

const BLOCK_TAGS: ReadonlySet<string> = new Set(['latest', 'safe', 'finalized'])

/** A parameter list of `min` to `max` entries; a missing list is an empty one. */
export function paramRange (params: unknown, min: number, max: number): readonly unknown[] {
  const list = params === undefined ? [] : params
  if (!Array.isArray(list) || list.length < min || list.length > max) {
    throw invalidParams(min === max ? `Expected ${String(min)} parameter${min === 1 ? '' : 's'}.` : `Expected ${String(min)} to ${String(max)} parameters.`)
  }
  return list as readonly unknown[]
}

/**
 * A block, as the module reads one: a tag, a number or a hash. A light client sees no mempool, so `pending` reads as `latest`; `earliest`
 * is block 0; EIP-1898's object names a number or a hash. Left out, the module reads `latest`.
 */
export function blockParam (value: unknown): string {
  if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
    const keys = Object.keys(value)
    const named = (value as { blockNumber?: unknown, blockHash?: unknown })
    if (keys.length === 1 && keys[0] === 'blockNumber') return blockParam(named.blockNumber)
    if (keys.length === 1 && keys[0] === 'blockHash') return blockParam(named.blockHash)
    throw invalidParams('A block object names a blockNumber or a blockHash.')
  }
  if (typeof value === 'string') {
    if (BLOCK_TAGS.has(value)) return value
    if (value === 'pending') return 'latest'
    if (value === 'earliest') return '0x0'
    if (BLOCK_HASH.test(value)) return value
    if (QUANTITY.test(value)) return hexOfNumber(whole(value, 'The block'))
  }
  throw invalidParams('The block must be a tag, a hexadecimal number or a block hash.')
}

export const optionalBlock = (value: unknown): readonly string[] => value === undefined ? [] : [blockParam(value)]

export function hashParam (value: unknown, name: string): string {
  if (typeof value !== 'string' || !BLOCK_HASH.test(value)) throw invalidParams(`${name} must be a 32-byte hash.`)
  return value
}

const MAX_TOPIC_CHOICES = 32

/** One position of `topics`: a topic, null for any, or a choice of topics. A choice of one is that topic, and an empty one is any. */
export function topicParam (value: unknown): string | null | readonly string[] {
  if (value === null) return null
  if (Array.isArray(value)) {
    if (value.length > MAX_TOPIC_CHOICES) throw invalidParams(`A position of topics takes at most ${String(MAX_TOPIC_CHOICES)} topics.`)
    const choices = value.map((topic: unknown) => hashParam(topic, 'A topic'))
    return choices.length > 1 ? choices : choices[0] ?? null
  }
  return hashParam(value, 'A topic')
}

/**
 * `eth_getLogs` and a filter of logs: one filter object, over a range or one block named by its hash. An address may be one or a list. The module keeps a position's
 * single topic in `topics` and a choice of several in `topicChoices`.
 */
export function logFilterParam (value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw invalidParams('The filter must be an object.')
  const given = value as Record<string, unknown>
  for (const key of Object.keys(given)) if (!['fromBlock', 'toBlock', 'blockHash', 'address', 'topics'].includes(key)) throw invalidParams(`The filter field ${key.slice(0, 40)} is not supported.`)
  const out: Record<string, unknown> = {}
  if (NO_VALUE(given['blockHash'])) {
    for (const end of ['fromBlock', 'toBlock']) out[end] = NO_VALUE(given[end]) ? 'latest' : blockParam(given[end])
  } else {
    if (!NO_VALUE(given['fromBlock']) || !NO_VALUE(given['toBlock'])) throw invalidParams('A filter names a blockHash or a range of blocks, not both.')
    out['blockHash'] = hashParam(given['blockHash'], 'The blockHash')
  }
  if (!NO_VALUE(given['address'])) {
    const addresses = Array.isArray(given['address']) ? given['address'] as unknown[] : [given['address']]
    if (addresses.length > 32) throw invalidParams('A filter names at most 32 addresses.')
    out['address'] = addresses.map((address) => addressParam(address, 'An address'))
  }
  if (!NO_VALUE(given['topics'])) {
    const topics = given['topics']
    if (!Array.isArray(topics) || topics.length > 4) throw invalidParams('A filter names at most 4 topics.')
    const positions = topics.map(topicParam)
    out['topics'] = positions.map((position) => typeof position === 'string' ? position : null)
    if (positions.some((position) => Array.isArray(position))) out['topicChoices'] = positions.map((position) => Array.isArray(position) ? position : [])
  }
  return out
}
