// Reads the unsigned Ethereum transaction an Account is asked to sign: an EIP-1559 transaction (type 2) or a legacy one
// with replay protection (EIP-155). The signing hash is the Keccak-256 of the bytes themselves, so the reader's one
// job is to say what those bytes mean, and to refuse every spelling that two readers could read two ways.
import { bytesToNumberBE } from '@noble/curves/abstract/utils'

/** A decoded RLP item: a byte string or a list. */
export type RlpItem = Uint8Array | readonly RlpItem[]

export interface AccessListEntry {
  readonly address: Uint8Array
  readonly storageKeys: number
}

export interface EthTransaction {
  /** 2 for EIP-1559, 0 for a legacy transaction signed with EIP-155. */
  readonly type: 0 | 2
  readonly chainId: bigint
  readonly nonce: bigint
  readonly maxPriorityFeePerGas: bigint
  /** The gas price of a legacy transaction. */
  readonly maxFeePerGas: bigint
  readonly gasLimit: bigint
  /** 20 bytes, or null for a transaction that creates a contract. */
  readonly to: Uint8Array | null
  readonly value: bigint
  readonly data: Uint8Array
  readonly accessList: readonly AccessListEntry[]
}

export const MAX_TRANSACTION_BYTES = 131_072
const MAX_ITEMS = 4096
const MAX_DEPTH = 6
const UINT64_MAX = (1n << 64n) - 1n
const UINT256_MAX = (1n << 256n) - 1n
const EIP1559_TYPE = 0x02

interface Cursor { offset: number, items: number }

function lengthOf (bytes: Uint8Array, at: number, size: number): number | null {
  if (size > 4 || at + size > bytes.length || bytes[at] === 0) return null
  let length = 0
  for (let index = 0; index < size; index += 1) length = length * 256 + (bytes[at + index] ?? 0)
  return length
}

function readItem (bytes: Uint8Array, cursor: Cursor, depth: number): RlpItem | null {
  cursor.items += 1
  if (cursor.items > MAX_ITEMS || depth > MAX_DEPTH || cursor.offset >= bytes.length) return null
  const head = bytes[cursor.offset] as number
  const start = cursor.offset + 1
  if (head < 0x80) { cursor.offset = start; return bytes.subarray(start - 1, start) }
  const isList = head >= 0xc0
  const short = isList ? 0xc0 : 0x80
  let length = head - short
  let from = start
  if (length > 55) {
    const lengthSize = length - 55
    const long = lengthOf(bytes, start, lengthSize)
    if (long === null || long < 56) return null
    length = long
    from = start + lengthSize
  }
  const end = from + length
  if (end > bytes.length) return null
  if (!isList) {
    if (length === 1 && (bytes[from] as number) < 0x80) return null
    cursor.offset = end
    return bytes.subarray(from, end)
  }
  const list: RlpItem[] = []
  cursor.offset = from
  while (cursor.offset < end) {
    const item = readItem(bytes.subarray(0, end), cursor, depth + 1)
    if (item === null) return null
    list.push(item)
  }
  return cursor.offset === end ? list : null
}

/** The one RLP value `bytes` holds, in canonical form (shortest lengths, no trailing byte), or null. */
export function rlpDecode (bytes: Uint8Array): RlpItem | null {
  const cursor: Cursor = { offset: 0, items: 0 }
  const item = readItem(bytes, cursor, 0)
  return item !== null && cursor.offset === bytes.length ? item : null
}

function integer (item: RlpItem | undefined, limit: bigint): bigint | null {
  if (!(item instanceof Uint8Array) || (item.length > 0 && item[0] === 0) || item.length > 32) return null
  const value = item.length === 0 ? 0n : bytesToNumberBE(item)
  return value <= limit ? value : null
}

function accessListOf (item: RlpItem | undefined): AccessListEntry[] | null {
  if (!Array.isArray(item)) return null
  const entries: AccessListEntry[] = []
  for (const entry of item as readonly RlpItem[]) {
    if (!Array.isArray(entry) || entry.length !== 2) return null
    const [address, keys] = entry as readonly RlpItem[]
    if (!(address instanceof Uint8Array) || address.length !== 20 || !Array.isArray(keys)) return null
    if ((keys as readonly RlpItem[]).some((key) => !(key instanceof Uint8Array) || key.length !== 32)) return null
    entries.push({ address, storageKeys: (keys as readonly RlpItem[]).length })
  }
  return entries
}

function destination (item: RlpItem | undefined): Uint8Array | null | undefined {
  if (!(item instanceof Uint8Array)) return undefined
  if (item.length === 0) return null
  return item.length === 20 ? item : undefined
}

/**
 * The transaction `payload` encodes, or null when it is not exactly one of the two forms: type 2 as 0x02 and the nine
 * fields of EIP-1559, legacy as the nine fields of EIP-155 with the two empty signature slots. Integers carry no
 * leading zero, the chain id is not 0, and a fee cap below the tip is refused. Types 1, 3 and 4 and a legacy
 * transaction without a chain id are refused, not skipped: signing one would let another network replay it, or
 * would hand an account's authority to a contract.
 */
export function parseUnsignedTransaction (payload: Uint8Array): EthTransaction | null {
  if (payload.length === 0 || payload.length > MAX_TRANSACTION_BYTES) return null
  const typed = payload[0] === EIP1559_TYPE
  const list = rlpDecode(typed ? payload.subarray(1) : payload)
  if (!Array.isArray(list)) return null
  const fields = list as readonly RlpItem[]
  if (fields.length !== 9) return null
  const data = fields[typed ? 7 : 5]
  const to = destination(fields[typed ? 5 : 3])
  if (!(data instanceof Uint8Array) || to === undefined) return null
  const value = integer(fields[typed ? 6 : 4], UINT256_MAX)
  const gasLimit = integer(fields[typed ? 4 : 2], UINT64_MAX)
  if (value === null || gasLimit === null) return null
  if (typed) {
    const chainId = integer(fields[0], UINT64_MAX)
    const nonce = integer(fields[1], UINT64_MAX)
    const tip = integer(fields[2], UINT256_MAX)
    const cap = integer(fields[3], UINT256_MAX)
    const accessList = accessListOf(fields[8])
    if (chainId === null || chainId === 0n || nonce === null || tip === null || cap === null || cap < tip || accessList === null) return null
    return { type: 2, chainId, nonce, maxPriorityFeePerGas: tip, maxFeePerGas: cap, gasLimit, to, value, data, accessList }
  }
  const nonce = integer(fields[0], UINT64_MAX)
  const price = integer(fields[1], UINT256_MAX)
  const chainId = integer(fields[6], UINT64_MAX)
  const [r, s] = [fields[7], fields[8]]
  const unsignedSlots = r instanceof Uint8Array && s instanceof Uint8Array && r.length === 0 && s.length === 0
  if (nonce === null || price === null || chainId === null || chainId === 0n || !unsignedSlots) return null
  return { type: 0, chainId, nonce, maxPriorityFeePerGas: price, maxFeePerGas: price, gasLimit, to, value, data, accessList: [] }
}
