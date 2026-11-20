// What a WebAssembly decoder may declare, read from the module's sections without compiling it: the host
// that runs it refuses the module before any code of it exists, and an installer can refuse it early.

import { DECODER_MAX_MEMORY_PAGES } from './module-format.js'

/** The elements a decoder's table may declare as its maximum. */
export const MAX_DECODER_TABLE = 10_000
/** The largest decoder file the host accepts. */
export const MAX_DECODER_BYTES = 1_048_576

export type WasmLimits =
  | { readonly ok: true, readonly minPages: number, readonly maxPages: number }
  | { readonly ok: false, readonly reason: string }

const MAGIC = [0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]
const SECTION_TABLE = 4
const SECTION_MEMORY = 5
const SECTION_IMPORT = 2

class Refused extends Error {}

class Reader {
  position: number
  readonly bytes: Uint8Array
  readonly end: number
  constructor (bytes: Uint8Array, start: number, end: number) {
    this.bytes = bytes
    this.end = end
    this.position = start
  }

  byte (): number {
    if (this.position >= this.end) throw new Refused('the module ends inside a section')
    return this.bytes[this.position++] as number
  }

  /** An unsigned LEB128 of at most 32 bits. */
  u32 (): number {
    let result = 0
    for (let shift = 0; shift < 35; shift += 7) {
      const byte = this.byte()
      result += (byte & 0x7f) * 2 ** shift
      if ((byte & 0x80) === 0) {
        if (result > 0xffffffff) throw new Refused('a number is larger than 32 bits')
        return result
      }
    }
    throw new Refused('a number is longer than 5 bytes')
  }

  /** Reads past a signed LEB128 of at most 33 bits (a heap type), which is not interpreted. */
  skipS33 (): void {
    for (let count = 0; count < 5; count += 1) {
      if ((this.byte() & 0x80) === 0) return
    }
    throw new Refused('a number is longer than 5 bytes')
  }
}

/** Reads a limits entry: flags 0 (minimum) or 1 (minimum and maximum). Shared and 64-bit forms are refused. */
function limits (reader: Reader, what: string): { min: number, max: number | undefined } {
  const flags = reader.byte()
  if (flags !== 0 && flags !== 1) throw new Refused(`${what} is shared or 64-bit`)
  const min = reader.u32()
  return { min, max: flags === 1 ? reader.u32() : undefined }
}

/** Reads a table's element type: funcref, externref or a typed reference (a nullability byte, then a heap type). Anything else, an initialised table included, is refused, so that the limits that follow are read from where they are. */
function tableElementType (reader: Reader): void {
  const type = reader.byte()
  if (type === 0x70 || type === 0x6f) return
  if (type === 0x63 || type === 0x64) {
    reader.skipS33()
    return
  }
  throw new Refused(type === 0x40 ? 'a table has an initialiser' : 'a table holds something other than references')
}

/** Whether `bytes` is a WebAssembly decoder the host may instantiate: no imports, one memory with a declared maximum of at most 256 pages, tables with a bounded maximum. */
export function checkWasmLimits (bytes: Uint8Array): WasmLimits {
  if (bytes.byteLength > MAX_DECODER_BYTES) return { ok: false, reason: 'the module is larger than 1 MiB' }
  if (bytes.byteLength < MAGIC.length || MAGIC.some((value, index) => bytes[index] !== value)) return { ok: false, reason: 'not a WebAssembly module of version 1' }
  let memory: { min: number, max: number } | undefined
  try {
    let position = MAGIC.length
    while (position < bytes.byteLength) {
      const header = new Reader(bytes, position, bytes.byteLength)
      const id = header.byte()
      const size = header.u32()
      const end = header.position + size
      if (end > bytes.byteLength) return { ok: false, reason: 'a section runs past the end of the module' }
      const section = new Reader(bytes, header.position, end)
      if (id === SECTION_IMPORT) {
        if (section.u32() > 0) return { ok: false, reason: 'the module imports something' }
      } else if (id === SECTION_MEMORY) {
        const count = section.u32()
        if (count !== 1 || memory !== undefined) return { ok: false, reason: 'the module must declare exactly one memory' }
        const declared = limits(section, 'the memory')
        if (declared.max === undefined) return { ok: false, reason: 'the memory declares no maximum' }
        if (declared.max > DECODER_MAX_MEMORY_PAGES) return { ok: false, reason: `the memory may grow past ${String(DECODER_MAX_MEMORY_PAGES)} pages` }
        if (declared.min > declared.max) return { ok: false, reason: 'the memory starts larger than its maximum' }
        memory = { min: declared.min, max: declared.max }
      } else if (id === SECTION_TABLE) {
        const count = section.u32()
        for (let index = 0; index < count; index += 1) {
          tableElementType(section)
          const declared = limits(section, 'a table')
          if (declared.max === undefined || declared.max > MAX_DECODER_TABLE) return { ok: false, reason: 'a table declares no bounded maximum' }
        }
        if (section.position !== end) return { ok: false, reason: 'the table section holds more than its tables' }
      }
      position = end
    }
  } catch (error) {
    if (error instanceof Refused) return { ok: false, reason: error.message }
    throw error
  }
  if (memory === undefined) return { ok: false, reason: 'the module declares no memory' }
  return { ok: true, minPages: memory.min, maxPages: memory.max }
}
