// The part of a contract's code that says which contract it is, hashed: the shape a Web3 Score provider files a per-person copy
// under (docs/architecture/web3-score-provider.md section Identifiers, `evmcode`). Pure; `evmcodeFor` in src/trust/ writes the identifier.
import { keccak_256 } from '@noble/hashes/sha3.js'
import { hexToBytes } from '@noble/hashes/utils.js'

/** An EIP-1167 minimal proxy: the head, 20 bytes naming the contract it delegates to, then the tail. */
export const CLONE_BYTES = 45
const CLONE_HEAD = hexToBytes('363d3d373d3d3d363d73')
const CLONE_TAIL = hexToBytes('5af43d82803e903d91602b57fd5bf3')
const DELEGATE_BYTES = 20

const hasBytesAt = (code: Uint8Array, at: number, expected: Uint8Array): boolean => expected.every((byte, index) => code[at + index] === byte)

/**
 * keccak-256 of the 45 bytes of a minimal proxy when `code` starts with one, of the whole `code` otherwise, and undefined for no
 * code. Bytes appended after a proxy's 45 are per-copy data the proxy never runs, so every copy of one delegate shares a shape.
 * A proxy cut short by a byte is not one: its whole code counts.
 */
export function codeShapeHash (code: Uint8Array): Uint8Array | undefined {
  if (code.length === 0) return undefined
  const isClone = code.length >= CLONE_BYTES && hasBytesAt(code, 0, CLONE_HEAD) && hasBytesAt(code, CLONE_HEAD.length + DELEGATE_BYTES, CLONE_TAIL)
  return keccak_256(isClone ? code.subarray(0, CLONE_BYTES) : code)
}
