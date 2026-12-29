// The spelling of a contract as a Web3 Score provider files it (docs/architecture/web3-score-provider.md section Identifiers): `caip10:` for the account, `evmcode:` for the code
// shared by every per-person copy of it, with the implementation the ERC-1967 slot names. Pure.

const CAIP10 = /^caip10:eip155:([1-9][0-9]{0,15}):(0x[0-9a-f]{40})$/
const WORD_BYTES = 32
const ADDRESS_BYTES = 20
/** keccak-256 of no bytes: what an account without code reports as its code hash. */
const EMPTY_CODE_HASH = 'c5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470'

export interface ContractSubject {
  readonly chainId: number
  readonly address: string
}

/** The contract a `caip10:` subject names, or undefined for any other text. */
export function contractOfSubject (subject: unknown): ContractSubject | undefined {
  const found = typeof subject === 'string' ? CAIP10.exec(subject) : null
  const chainId = Number(found?.[1])
  return found !== null && Number.isSafeInteger(chainId) ? { chainId, address: found[2] as string } : undefined
}

const hexOf = (bytes: Uint8Array): string => Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')

/**
 * The `evmcode:` identifier of a contract whose code shape hashes to `codeShapeHash` (32 bytes, from `codeShapeHash` in `code-shape.ts`) and whose ERC-1967 implementation slot holds
 * `slotWord`, or undefined when this has none: a hash that is not a code's (none, or an account without code), a slot word of another size, or one that is not an address.
 * A zero slot leaves the implementation out.
 */
export function evmcodeFor (chainId: number, codeShapeHash: Uint8Array, slotWord: Uint8Array): string | undefined {
  if (!Number.isSafeInteger(chainId) || chainId <= 0 || codeShapeHash.length !== WORD_BYTES || slotWord.length !== WORD_BYTES) return undefined
  const hash = hexOf(codeShapeHash)
  if (hash === EMPTY_CODE_HASH || codeShapeHash.every((byte) => byte === 0)) return undefined
  const implementation = slotWord.subarray(WORD_BYTES - ADDRESS_BYTES)
  if (slotWord.subarray(0, WORD_BYTES - ADDRESS_BYTES).some((byte) => byte !== 0)) return undefined
  const base = `evmcode:eip155:${chainId.toString()}:0x${hash}`
  return implementation.every((byte) => byte === 0) ? base : `${base}:0x${hexOf(implementation)}`
}
