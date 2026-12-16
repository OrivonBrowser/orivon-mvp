// The File a filename points at: `abi.encode(File)` stored as the code of a data contract, listing the chunks that make up the text.

import { bytesToHex, encodeAbiParameters, hexToBytes } from 'viem'
import { FILE_STORE_ABI } from './file-store.js'
import { EthfsRefused } from './refused.js'

export interface BytecodeSlice {
  /** Lower-case, 0x-prefixed. */
  readonly pointer: string
  /** Offset into the pointer's code; 1 skips the STOP byte. */
  readonly start: number
  /** Exclusive. */
  readonly end: number
}

export interface EthfsFile {
  readonly size: number
  readonly slices: readonly BytecodeSlice[]
}

/** Where a data contract's content starts: its code is a STOP byte, then the content. */
export const DATA_OFFSET = 1

const WORD = 32
const ADDRESS_BYTES = 20
const HEAD_BYTES = 4 * WORD
const SLICE_BYTES = 3 * WORD

const FILE_PARAMETER = FILE_STORE_ABI.find(item => item.type === 'function' && item.name === 'getFile')?.outputs[0]

/** `abi.encode(File)`, the content of the File's data contract. */
export function encodeFile (file: EthfsFile): Uint8Array {
  if (FILE_PARAMETER === undefined) throw new Error('the FileStore ABI has no getFile')
  const slices = file.slices.map(slice => ({ pointer: slice.pointer as `0x${string}`, start: slice.start, end: slice.end }))
  return hexToBytes(encodeAbiParameters([FILE_PARAMETER], [{ size: BigInt(file.size), slices }]))
}

function malformed (what: string): EthfsRefused {
  return new EthfsRefused('malformed-file', `the File is not what the FileStore writes: ${what}`)
}

function viewOf (content: Uint8Array): DataView {
  return new DataView(content.buffer, content.byteOffset, content.byteLength)
}

/** A word whose value fits `bytes` bytes: every byte above them is zero. */
function checkHigh (content: Uint8Array, at: number, bytes: number, what: string): void {
  for (let i = 0; i < WORD - bytes; i++) if (content[at + i] !== 0) throw malformed(`${what} is wider than ${String(bytes)} bytes`)
}

function uint32At (content: Uint8Array, at: number, what: string): number {
  checkHigh(content, at, 4, what)
  return viewOf(content).getUint32(at + WORD - 4)
}

function safeIntegerAt (content: Uint8Array, at: number, what: string): number {
  checkHigh(content, at, 8, what)
  const value = viewOf(content).getBigUint64(at + WORD - 8)
  if (value > BigInt(Number.MAX_SAFE_INTEGER)) throw malformed(`${what} does not fit a safe integer`)
  return Number(value)
}

/**
 * Reads `abi.encode(File)` exactly as the FileStore writes it: one word of offset, the size, the offset of the slices, their count,
 * then three words per slice. Any other layout is refused, so two byte strings never describe one File.
 */
export function decodeFile (content: Uint8Array): EthfsFile {
  if (content.length < HEAD_BYTES || (content.length - HEAD_BYTES) % SLICE_BYTES !== 0) throw malformed(`${String(content.length)} bytes is not a head and whole slices`)
  const count = (content.length - HEAD_BYTES) / SLICE_BYTES
  if (uint32At(content, 0, 'the offset of the File') !== WORD) throw malformed('the File does not start at the first word')
  const size = safeIntegerAt(content, WORD, 'size')
  if (uint32At(content, 2 * WORD, 'the offset of the slices') !== 2 * WORD) throw malformed('the slices do not follow the size')
  if (uint32At(content, 3 * WORD, 'the slice count') !== count) throw malformed('the slice count is not what the length holds')
  const slices: BytecodeSlice[] = []
  for (let i = 0; i < count; i++) {
    const at = HEAD_BYTES + i * SLICE_BYTES
    for (let b = 0; b < WORD - ADDRESS_BYTES; b++) if (content[at + b] !== 0) throw malformed(`slice ${String(i)} has a pointer wider than an address`)
    slices.push({
      pointer: bytesToHex(content.subarray(at + WORD - ADDRESS_BYTES, at + WORD)),
      start: uint32At(content, at + WORD, `slice ${String(i)} start`),
      end: uint32At(content, at + 2 * WORD, `slice ${String(i)} end`)
    })
  }
  return { size, slices }
}

/** The content of a data contract from its code: everything after the STOP byte. */
export function contentOfCode (code: Uint8Array, what: string): Uint8Array {
  if (code.length < DATA_OFFSET || code[0] !== 0) throw new EthfsRefused('mismatch', `${what} is not a data contract: its code does not start with STOP`)
  return code.subarray(DATA_OFFSET)
}
