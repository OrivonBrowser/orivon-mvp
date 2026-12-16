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
const LOG_BYTE = 8
/** The event data of the calibration files: five words, a 21-byte filename padded to one word, empty metadata. */
const CALIBRATED_EVENT_BYTES = 6 * 32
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

export interface EventSize {
  readonly filenameBytes: number
  readonly metadataBytes: number
}

const CALIBRATED_EVENT: EventSize = { filenameBytes: 21, metadataBytes: 0 }

/** The ABI data of `FileCreated`: three head words, the two lengths, and filename and metadata each padded to a word. */
function eventBytes (event: EventSize): number {
  return 5 * WORD + WORD * words(event.filenameBytes) + WORD * words(event.metadataBytes)
}

/**
 * `createFileFromPointers` for `slices` pointers of which `distinct` are different: each distinct one is a cold account to the contract.
 * The creation event is logged at 8 gas a byte, so a longer filename or metadata than the calibration's costs `event` more.
 */
export function estimateFileGas (data: Uint8Array, slices: number, distinct: number, event: EventSize = CALIBRATED_EVENT): number {
  const eventExtra = LOG_BYTE * Math.max(0, eventBytes(event) - CALIBRATED_EVENT_BYTES)
  const encoded = 4 * WORD + 3 * WORD * slices
  const stored = encoded + 1
  return TX_BASE + calldataGas(data) + CREATE2 + INITCODE_WORD * words(INITCODE_HEAD_BYTES + encoded) + CODE_BYTE * stored + NEW_SLOT + LOG + eventExtra +
    (2 + distinct) * COLD_ACCOUNT + slices * SLICE_WORK + memoryGas(data.length) + memoryGas(encoded) + FILE_FIXED
}
