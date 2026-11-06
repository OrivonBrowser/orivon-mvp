// What is checked before a byte of a file is used. A data contract names its own content, so a File and every chunk it lists can
// be held against their pointers; only the lookup of a filename needs a node's word.

import { type BytecodeSlice, contentOfCode, DATA_OFFSET, type EthfsFile } from './file.js'
import type { EthfsLimits } from './limits.js'
import { codeHasPointer } from './pointer.js'
import { EthfsRefused } from './refused.js'

/** `verified`: the chunk's bytes recompute its pointer. `unverifiable`: the slice takes only part of a contract's code, which no pointer commits to. */
export type SliceCheck = 'verified' | 'unverifiable'

/** Refuses a File no honest FileStore wrote or one this build will not fetch, before any chunk is asked for. */
export function checkFileShape (file: EthfsFile, limits: EthfsLimits): void {
  if (file.slices.length === 0) throw new EthfsRefused('malformed-file', 'the File lists no slices')
  if (file.slices.length > limits.maxSlices) throw new EthfsRefused('too-large', `the File lists ${String(file.slices.length)} slices, more than ${String(limits.maxSlices)}`)
  if (file.size > limits.maxFileBytes) throw new EthfsRefused('too-large', `the File is ${String(file.size)} bytes, more than ${String(limits.maxFileBytes)}`)
  let total = 0
  for (const [index, slice] of file.slices.entries()) {
    if (slice.end <= slice.start) throw new EthfsRefused('malformed-file', `slice ${String(index)} is empty`)
    total += slice.end - slice.start
  }
  if (total !== file.size) throw new EthfsRefused('size-mismatch', `the File says ${String(file.size)} bytes and its slices hold ${String(total)}`)
}

/** The File's own data contract: its code must recompute the pointer the filename (or the person) named. */
export function verifyFileCode (pointer: string, code: Uint8Array, deployer: string): Uint8Array {
  if (code.length < DATA_OFFSET || code[0] !== 0) throw new EthfsRefused('not-a-file', `nothing at ${pointer} is an EthFS File: its code is not a data contract`)
  const content = contentOfCode(code, `the File at ${pointer}`)
  if (!codeHasPointer(code, pointer, deployer)) throw new EthfsRefused('mismatch', `the code answered for the File at ${pointer} does not recompute that address`)
  return content
}

/**
 * A slice that spans a whole data contract (start 1, end at its code size) is accepted only when its bytes recompute its pointer.
 * Any other slice is `unverifiable`: the node's word is all there is, so the caller decides whether that is enough.
 */
export function checkSlice (slice: BytecodeSlice, code: Uint8Array, index: number, deployer: string): SliceCheck {
  if (slice.end > code.length) throw new EthfsRefused('out-of-bounds', `slice ${String(index)} ends at ${String(slice.end)}, past the ${String(code.length)} bytes at ${slice.pointer}`)
  if (slice.start !== DATA_OFFSET || slice.end !== code.length) return 'unverifiable'
  if (!codeHasPointer(code, slice.pointer, deployer)) throw new EthfsRefused('mismatch', `the code answered for slice ${String(index)} does not recompute ${slice.pointer}`)
  return 'verified'
}
