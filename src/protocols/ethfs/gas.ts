// What a planned transaction is expected to cost. These are models of the FileStore's and the factory's execution, checked against
// eth_estimateGas on Ethereum (tests/gas.test.ts), and they are for sizing a fee: the account signs against the node's own estimate.

import { INITCODE_HEAD_BYTES } from './pointer.js'

const TX_BASE = 21_000
const CREATE2 = 32_000
const INITCODE_WORD = 8
const CODE_BYTE = 200
const COLD_ACCOUNT = 2_600
const NEW_SLOT = 22_100
const LOG = 1_500 + 8 * 256
const SLICE_WORK = 3_000
const CHUNK_FIXED = 2_000
const FILE_FIXED = 7_000
const WORD = 32

/** EIP-2028: 4 gas for a zero byte, 16 for any other. */
export function calldataGas (data: Uint8Array): number {
  let gas = 0
  for (const byte of data) gas += byte === 0 ? 4 : 16
  return gas
}

function words (bytes: number): number {
  return Math.ceil(bytes / WORD)
}

function memoryGas (bytes: number): number {
  const w = words(bytes)
  return 3 * w + Math.floor((w * w) / 512)
}

/** A chunk through the factory: `data` is the salt and the creation code. */
export function estimateChunkGas (data: Uint8Array): number {
  const initcode = data.length - WORD
  const stored = initcode - INITCODE_HEAD_BYTES + 1
  return TX_BASE + calldataGas(data) + CREATE2 + INITCODE_WORD * words(initcode) + CODE_BYTE * stored + memoryGas(data.length) + memoryGas(stored) + CHUNK_FIXED
}

/** `createFileFromPointers` for `slices` pointers of which `distinct` are different: each distinct one is a cold account to the contract. */
export function estimateFileGas (data: Uint8Array, slices: number, distinct: number): number {
  const encoded = 4 * WORD + 3 * WORD * slices
  const stored = encoded + 1
  return TX_BASE + calldataGas(data) + CREATE2 + INITCODE_WORD * words(INITCODE_HEAD_BYTES + encoded) + CODE_BYTE * stored + NEW_SLOT + LOG +
    (2 + distinct) * COLD_ACCOUNT + slices * SLICE_WORK + memoryGas(data.length) + memoryGas(encoded) + FILE_FIXED
}
