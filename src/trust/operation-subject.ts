// The identifiers a Web3 Score provider files an operation's rating under: the `caip10:` identifier of the contract the
// operation calls, and the `evmcode:` identifier of the code it runs (docs/architecture/web3-score-provider.md section
// Identifiers). Pure; the code-shape hash `evmcodeFor` takes is made by the installed Crypto of the chain (see README.md's Design notes).

export interface OperationTarget {
  /** An EVM chain: its number, its CAIP-2 name (`eip155:1`) or the number as decimal text. A chain of another namespace has no subject yet. */
  readonly chainId: number | string
  /** The contract's `0x` address, in any letter case. */
  readonly address: string
}

const CHAIN_REFERENCE = /^[1-9][0-9]{0,15}$/
const EVM_ADDRESS = /^0x[0-9a-fA-F]{40}$/
const CAIP10 = /^caip10:eip155:[1-9][0-9]{0,15}:0x[0-9a-f]{40}$/
const EVMCODE = /^evmcode:eip155:[1-9][0-9]{0,15}:0x[0-9a-f]{64}(?::0x[0-9a-f]{40})?$/
const WORD_BYTES = 32
const ADDRESS_BYTES = 20
/** keccak-256 of no bytes: what an account without code reports as its code hash. */
const EMPTY_CODE_HASH = 'c5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470'

function chainReference (chainId: number | string): string | undefined {
  if (typeof chainId === 'number') return Number.isSafeInteger(chainId) && chainId > 0 ? String(chainId) : undefined
  const reference = chainId.startsWith('eip155:') ? chainId.slice('eip155:'.length) : chainId
  return CHAIN_REFERENCE.test(reference) && Number.isSafeInteger(Number(reference)) ? reference : undefined
}

/** The number of an EVM chain given as `caip10For` reads it, or undefined for any other value. */
export function evmChainNumber (chainId: number | string): number | undefined {
  const reference = chainReference(chainId)
  return reference === undefined ? undefined : Number(reference)
}

/**
 * The subject of an operation that calls `address` on `chainId`, or undefined when this build has none for it: the
 * confirmation then reads "not rated". Every identifier is `<type>:<value>`, so the CAIP-10 account carries its `caip10:`
 * type. The address is written in lowercase, because the bucket is the hash of the whole identifier and a provider files
 * each contract under one spelling.
 */
export function caip10For (target: OperationTarget): string | undefined {
  const reference = chainReference(target.chainId)
  if (reference === undefined || !EVM_ADDRESS.test(target.address)) return undefined
  return `caip10:eip155:${reference}:${target.address.toLowerCase()}`
}

/** Whether `id` is exactly the form `caip10For` writes, so a value that breaks it is never looked up. */
export function isCaip10 (id: string): boolean {
  return CAIP10.test(id) && Number.isSafeInteger(Number(id.split(':')[2]))
}

const SUBJECT = /^[a-z][a-z0-9-]{1,31}:[\x21-\x7e]{1,222}$/

/** Whether `id` is `<type>:<value>` a provider may file a rating under: an identifier of an EVM chain in the exact form this file writes, any other type one line of plain text. */
export function isSubjectId (id: string): boolean {
  if (id.startsWith('caip10:eip155:')) return isCaip10(id)
  if (id.startsWith('evmcode:eip155:')) return isEvmcode(id)
  return SUBJECT.test(id)
}

/** The address of a `caip10:` identifier of an EVM chain, or undefined for any other. */
export const addressOfCaip10 = (id: string): string | undefined => isCaip10(id) ? id.slice(id.lastIndexOf(':') + 1) : undefined

const hexOf = (bytes: Uint8Array): string => Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')

/**
 * The `evmcode:` identifier of a contract whose code shape hashes to `codeShapeHash` (32 bytes, from `codeShapeHash` in
 * src/packages/wallet/eth/told/code-shape.ts or an account proof's code hash) and whose ERC-1967 implementation slot holds `slotWord`,
 * or undefined when this build has none: a chain it does not name, a hash that is not a code's (none, or an account
 * without code), a slot word of another size, or one that is not an address. A zero slot leaves the implementation out.
 */
export function evmcodeFor (chainId: number | string, codeShapeHash: Uint8Array, slotWord: Uint8Array): string | undefined {
  const reference = chainReference(chainId)
  if (reference === undefined || codeShapeHash.length !== WORD_BYTES || slotWord.length !== WORD_BYTES) return undefined
  const hash = hexOf(codeShapeHash)
  if (hash === EMPTY_CODE_HASH || codeShapeHash.every((byte) => byte === 0)) return undefined
  const implementation = slotWord.subarray(WORD_BYTES - ADDRESS_BYTES)
  if (slotWord.subarray(0, WORD_BYTES - ADDRESS_BYTES).some((byte) => byte !== 0)) return undefined
  const base = `evmcode:eip155:${reference}:0x${hash}`
  return implementation.every((byte) => byte === 0) ? base : `${base}:0x${hexOf(implementation)}`
}

/** Whether `id` is exactly the form `evmcodeFor` writes, so a value that breaks it is never looked up. */
export function isEvmcode (id: string): boolean {
  return EVMCODE.test(id) && Number.isSafeInteger(Number(id.split(':')[2]))
}
