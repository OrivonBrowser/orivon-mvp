// A pointer is the CREATE2 address of a data contract, so the address commits to the bytes: content that recomputes its pointer
// needs no node's word.

import { getCreate2Address, hexToBytes, keccak256 } from 'viem'
import { DATA_OFFSET } from './file.js'
import { POINTER_SALT, SINGLETON_FACTORY } from './file-store.js'
import { DEFAULT_LIMITS } from './limits.js'

/**
 * The constructor every data contract is made with: PUSH2 length+1, DUP1, PUSH1 10, RETURNDATASIZE, CODECOPY, RETURNDATASIZE, RETURN,
 * STOP. It returns the STOP byte and the content that follows it, so the code of the contract is `0x00 ++ content`.
 */
const INITCODE_HEAD = hexToBytes('0x61000080600a3d393df300')
const LENGTH_AT = 1
export const INITCODE_HEAD_BYTES = INITCODE_HEAD.length

/** The creation code the FileStore hands the deployer for `content`. */
export function initcodeOf (content: Uint8Array): Uint8Array {
  if (content.length > DEFAULT_LIMITS.maxChunkBytes) throw new RangeError(`${String(content.length)} bytes do not fit one data contract`)
  const initcode = new Uint8Array(INITCODE_HEAD_BYTES + content.length)
  initcode.set(INITCODE_HEAD)
  new DataView(initcode.buffer).setUint16(LENGTH_AT, content.length + DATA_OFFSET)
  initcode.set(content, INITCODE_HEAD_BYTES)
  return initcode
}

/** The address `content` is deployed at through `deployer` (the Safe Singleton Factory unless told otherwise), lower-case. */
export function pointerOf (content: Uint8Array, deployer: string = SINGLETON_FACTORY): string {
  return getCreate2Address({ from: deployer as `0x${string}`, salt: POINTER_SALT, bytecodeHash: keccak256(initcodeOf(content)) }).toLowerCase()
}

/** Whether `code` is the code of the data contract at `pointer`: a STOP byte, then content that recomputes it. */
export function codeHasPointer (code: Uint8Array, pointer: string, deployer: string = SINGLETON_FACTORY): boolean {
  if (code.length < DATA_OFFSET || code[0] !== 0 || code.length - DATA_OFFSET > DEFAULT_LIMITS.maxChunkBytes) return false
  return pointerOf(code.subarray(DATA_OFFSET), deployer) === pointer.toLowerCase()
}
