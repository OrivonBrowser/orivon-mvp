// The Universal Router's `execute` call read into its commands, strictly. The ABI of the call is accepted in one spelling only (the one every
// encoder writes: offsets in order, padding zero, nothing after the last byte), so the commands read here are the commands the contract runs.
// Anything else, a size over a bound or a command whose input does not fit its layout, reads as null and the caller says it cannot read it.
// Noble only: the decoder the main process loads reaches this file.
import { bytesToHex } from '@noble/hashes/utils.js'
import { toChecksumAddress } from '../../sign-payloads/eth-address.js'
import { ADDRESS_THIS, MSG_SENDER } from '../uniswap-contracts.js'

/** `execute(bytes,bytes[],uint256)` and `execute(bytes,bytes[])`. */
export const EXECUTE_WITH_DEADLINE = '0x3593564c'
export const EXECUTE = '0x24856bc3'

export const MAX_COMMANDS = 12
export const MAX_INPUT_BYTES = 1024
export const MAX_CALLDATA_BYTES = 16_384
/** Pools a V3 path crosses at most (and tokens a V2 path has, less one). */
export const MAX_HOPS = 4

const WORD = 32
const FLAG_ALLOW_REVERT = 0x80
const COMMAND_TYPE_MASK = 0x3f
const RESERVED_BIT = 0x40
export const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000'

export const COMMAND = {
  V3_SWAP_EXACT_IN: 0x00, V3_SWAP_EXACT_OUT: 0x01, PERMIT2_TRANSFER_FROM: 0x02, SWEEP: 0x04, TRANSFER: 0x05, PAY_PORTION: 0x06,
  V2_SWAP_EXACT_IN: 0x08, V2_SWAP_EXACT_OUT: 0x09, PERMIT2_PERMIT: 0x0a, WRAP_ETH: 0x0b, UNWRAP_WETH: 0x0c
} as const

const NAMES: ReadonlyMap<number, string> = new Map(Object.entries(COMMAND).map(([name, code]) => [code, name]))

/** Who gets what a command pays out: the caller, the router, or an address spelled in the input. */
export type Party = 'sender' | 'router' | string

export type Step =
  | { readonly kind: 'swap', readonly exact: 'in' | 'out', readonly recipient: Party, readonly amount: bigint, readonly limit: bigint, readonly tokens: readonly string[], readonly fees: readonly number[], readonly payerIsUser: boolean }
  | { readonly kind: 'wrap', readonly recipient: Party, readonly amount: bigint }
  | { readonly kind: 'unwrap', readonly recipient: Party, readonly amountMin: bigint }
  | { readonly kind: 'sweep', readonly token: string, readonly recipient: Party, readonly amountMin: bigint }
  | { readonly kind: 'transfer', readonly token: string, readonly recipient: Party, readonly amount: bigint }
  | { readonly kind: 'portion', readonly token: string, readonly recipient: Party, readonly bips: bigint }
  | { readonly kind: 'permit-transfer', readonly token: string, readonly recipient: Party, readonly amount: bigint }
  | { readonly kind: 'permit', readonly token: string, readonly spender: string, readonly amount: bigint, readonly expiration: bigint }
  | { readonly kind: 'unknown' }

export type Command = Step & {
  /** The command byte as sent. */
  readonly byte: number
  readonly allowRevert: boolean
  /** The command's name, or `0x10` for one the browser has no reading of. */
  readonly name: string
}

export interface ParsedExecute {
  readonly commands: readonly Command[]
  /** Seconds since 1970; null for the form of `execute` that carries none. */
  readonly deadline: bigint | null
}

const pad = (length: number): number => Math.ceil(length / WORD) * WORD

function wordAt (bytes: Uint8Array, offset: number): bigint | null {
  if (offset < 0 || offset + WORD > bytes.length) return null
  return BigInt(`0x${bytesToHex(bytes.subarray(offset, offset + WORD))}`)
}

const small = (value: bigint | null): number | null => value !== null && value <= BigInt(MAX_CALLDATA_BYTES) ? Number(value) : null

function addressWord (bytes: Uint8Array, offset: number): string | null {
  const word = bytes.subarray(offset, offset + WORD)
  if (word.length !== WORD || word.subarray(0, 12).some((byte) => byte !== 0)) return null
  return toChecksumAddress(word.subarray(12))
}

function party (bytes: Uint8Array, offset: number): Party | null {
  const address = addressWord(bytes, offset)
  if (address === null) return null
  const lower = address.toLowerCase()
  return lower === MSG_SENDER ? 'sender' : lower === ADDRESS_THIS ? 'router' : address
}

/** `bytes` data at `offset` of `from`: the length word, the bytes, zero padding; null when it does not fit or its padding is not zero. */
function bytesAt (from: Uint8Array, offset: number, max: number): { readonly value: Uint8Array, readonly end: number } | null {
  const length = small(wordAt(from, offset))
  if (length === null || length > max) return null
  const start = offset + WORD
  const end = start + pad(length)
  if (end > from.length || from.subarray(start + length, end).some((byte) => byte !== 0)) return null
  return { value: from.subarray(start, start + length), end }
}

/** The input has `words` head words, the one at `at` is the offset of `bytes` data that follows them and ends the input. */
function withTail (input: Uint8Array, words: number, at: number, max: number): Uint8Array | null {
  if (wordAt(input, at * WORD) !== BigInt(words * WORD)) return null
  const tail = bytesAt(input, words * WORD, max)
  return tail === null || tail.end !== input.length ? null : tail.value
}

function v3Path (path: Uint8Array): { readonly tokens: string[], readonly fees: number[] } | null {
  if (path.length < 43 || (path.length - 20) % 23 !== 0 || (path.length - 20) / 23 > MAX_HOPS) return null
  const tokens: string[] = [toChecksumAddress(path.subarray(0, 20))]
  const fees: number[] = []
  for (let at = 20; at < path.length; at += 23) {
    fees.push((path[at] as number) * 65_536 + (path[at + 1] as number) * 256 + (path[at + 2] as number))
    tokens.push(toChecksumAddress(path.subarray(at + 3, at + 23)))
  }
  return { tokens, fees }
}

function v3Swap (input: Uint8Array, exact: 'in' | 'out'): Step | null {
  const path = withTail(input, 5, 3, 20 + 23 * MAX_HOPS)
  const recipient = party(input, 0)
  const amount = wordAt(input, WORD)
  const limit = wordAt(input, 2 * WORD)
  const payer = wordAt(input, 4 * WORD)
  const read = path === null ? null : v3Path(path)
  if (read === null || recipient === null || amount === null || limit === null || payer === null || payer > 1n) return null
  // An exact-output path is written from the token that comes out back to the one that goes in.
  const tokens = exact === 'out' ? read.tokens.slice().reverse() : read.tokens
  const fees = exact === 'out' ? read.fees.slice().reverse() : read.fees
  return { kind: 'swap', exact, recipient, amount, limit, tokens, fees, payerIsUser: payer === 1n }
}

function v2Swap (input: Uint8Array, exact: 'in' | 'out'): Step | null {
  const recipient = party(input, 0)
  const amount = wordAt(input, WORD)
  const limit = wordAt(input, 2 * WORD)
  const payer = wordAt(input, 4 * WORD)
  const count = small(wordAt(input, 5 * WORD))
  if (wordAt(input, 3 * WORD) !== BigInt(5 * WORD) || count === null || count < 2 || count > MAX_HOPS + 1 || input.length !== (6 + count) * WORD) return null
  const tokens: string[] = []
  for (let index = 0; index < count; index += 1) {
    const token = addressWord(input, (6 + index) * WORD)
    if (token === null) return null
    tokens.push(token)
  }
  if (recipient === null || amount === null || limit === null || payer === null || payer > 1n) return null
  return { kind: 'swap', exact, recipient, amount, limit, tokens, fees: [], payerIsUser: payer === 1n }
}

function triple (input: Uint8Array, make: (token: string, recipient: Party, value: bigint) => Step): Step | null {
  const token = addressWord(input, 0)
  const recipient = party(input, WORD)
  const value = wordAt(input, 2 * WORD)
  return input.length !== 3 * WORD || token === null || recipient === null || value === null ? null : make(token, recipient, value)
}

function pair (input: Uint8Array, make: (recipient: Party, value: bigint) => Step): Step | null {
  const recipient = party(input, 0)
  const value = wordAt(input, WORD)
  return input.length !== 2 * WORD || recipient === null || value === null ? null : make(recipient, value)
}

/** PERMIT2_PERMIT: a PermitSingle (six words) and the signature, 65 bytes, behind an offset. */
function permit (input: Uint8Array): Step | null {
  const signature = withTail(input, 7, 6, 65)
  const token = addressWord(input, 0)
  const amount = wordAt(input, WORD)
  const expiration = wordAt(input, 2 * WORD)
  const spender = addressWord(input, 4 * WORD)
  if (signature === null || signature.length !== 65 || token === null || spender === null || amount === null || expiration === null || amount >= 1n << 160n || expiration >= 1n << 48n) return null
  return { kind: 'permit', token, spender, amount, expiration }
}

function stepOf (type: number, input: Uint8Array): Step | null {
  switch (type) {
    case COMMAND.V3_SWAP_EXACT_IN: return v3Swap(input, 'in')
    case COMMAND.V3_SWAP_EXACT_OUT: return v3Swap(input, 'out')
    case COMMAND.V2_SWAP_EXACT_IN: return v2Swap(input, 'in')
    case COMMAND.V2_SWAP_EXACT_OUT: return v2Swap(input, 'out')
    case COMMAND.PERMIT2_TRANSFER_FROM: return triple(input, (token, recipient, amount) => amount >= 1n << 160n ? { kind: 'unknown' } : { kind: 'permit-transfer', token, recipient, amount })
    case COMMAND.SWEEP: return triple(input, (token, recipient, amountMin) => ({ kind: 'sweep', token, recipient, amountMin }))
    case COMMAND.TRANSFER: return triple(input, (token, recipient, amount) => ({ kind: 'transfer', token, recipient, amount }))
    case COMMAND.PAY_PORTION: return triple(input, (token, recipient, bips) => bips > 10_000n ? { kind: 'unknown' } : { kind: 'portion', token, recipient, bips })
    case COMMAND.WRAP_ETH: return pair(input, (recipient, amount) => ({ kind: 'wrap', recipient, amount }))
    case COMMAND.UNWRAP_WETH: return pair(input, (recipient, amountMin) => ({ kind: 'unwrap', recipient, amountMin }))
    case COMMAND.PERMIT2_PERMIT: return permit(input)
    default: return { kind: 'unknown' }
  }
}

/** Whether `data` begins with one of the two `execute` selectors. */
export function isExecuteCall (data: Uint8Array): boolean {
  const selector = data.length < 4 ? '' : `0x${bytesToHex(data.subarray(0, 4))}`
  return selector === EXECUTE_WITH_DEADLINE || selector === EXECUTE
}

/** The commands of an `execute` call, or null when its bytes are not the canonical encoding of one the browser can read in full. */
export function parseExecute (data: Uint8Array): ParsedExecute | null {
  if (!isExecuteCall(data) || data.length > MAX_CALLDATA_BYTES) return null
  const withDeadline = bytesToHex(data.subarray(0, 4)) === EXECUTE_WITH_DEADLINE.slice(2)
  const body = data.subarray(4)
  const head = (withDeadline ? 3 : 2) * WORD
  if (wordAt(body, 0) !== BigInt(head)) return null
  const codes = bytesAt(body, head, MAX_COMMANDS)
  if (codes === null || wordAt(body, WORD) !== BigInt(codes.end)) return null
  const count = small(wordAt(body, codes.end))
  if (count === null || count !== codes.value.length) return null
  // Each element of the array is placed right after the one before it, offsets counted from the first word after the count.
  const base = codes.end + WORD
  let expected = count * WORD
  let end = base + expected
  const inputs: Uint8Array[] = []
  for (let index = 0; index < count; index += 1) {
    if (wordAt(body, base + index * WORD) !== BigInt(expected)) return null
    const element = bytesAt(body, base + expected, MAX_INPUT_BYTES)
    if (element === null) return null
    inputs.push(element.value)
    expected = element.end - base
    end = element.end
  }
  const deadline = withDeadline ? wordAt(body, 2 * WORD) : null
  if (end !== body.length || (withDeadline && deadline === null)) return null
  const commands: Command[] = []
  for (const [index, byte] of codes.value.entries()) {
    const type = byte & COMMAND_TYPE_MASK
    const step = (byte & RESERVED_BIT) === 0 ? stepOf(type, inputs[index] as Uint8Array) : { kind: 'unknown' } as const
    if (step === null) return null
    commands.push({ ...step, byte, allowRevert: (byte & FLAG_ALLOW_REVERT) !== 0, name: NAMES.get(type) ?? `0x${byte.toString(16).padStart(2, '0')}` })
  }
  return { commands, deadline }
}

export const isZeroAddress = (address: string): boolean => address.toLowerCase() === ZERO_ADDRESS
