import { describe, expect, it } from 'vitest'
import { MAX_DECODER_BYTES, checkWasmLimits } from '../wasm-limits.js'

const HEADER = [0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]

function section (id: number, content: number[]): number[] {
  return [id, content.length, ...content]
}

function module (...sections: number[][]): Uint8Array {
  return Uint8Array.from([...HEADER, ...sections.flat()])
}

const memory = (flags: number, ...numbers: number[]): number[] => section(5, [1, flags, ...numbers])

describe('checkWasmLimits', () => {
  it('accepts a module with one memory that declares a maximum', () => {
    expect(checkWasmLimits(module(memory(1, 1, 4)))).toEqual({ ok: true, minPages: 1, maxPages: 4 })
  })

  it('accepts a maximum of exactly 256 pages, written as a two-byte number', () => {
    expect(checkWasmLimits(module(memory(1, 1, 0x80, 0x02)))).toEqual({ ok: true, minPages: 1, maxPages: 256 })
  })

  it('refuses a memory with no maximum', () => {
    expect(checkWasmLimits(module(memory(0, 1)))).toEqual({ ok: false, reason: 'the memory declares no maximum' })
  })

  it('refuses a maximum above 256 pages', () => {
    const result = checkWasmLimits(module(memory(1, 1, 0x81, 0x02)))
    expect(result.ok).toBe(false)
  })

  it('refuses a memory that starts above its maximum, and a shared or 64-bit one', () => {
    expect(checkWasmLimits(module(memory(1, 5, 2))).ok).toBe(false)
    expect(checkWasmLimits(module(memory(3, 1, 2))).ok).toBe(false)
    expect(checkWasmLimits(module(memory(5, 1, 2))).ok).toBe(false)
  })

  it('refuses a module with any import', () => {
    const imports = section(2, [1, 1, 0x65, 1, 0x66, 0x00, 0x00])
    expect(checkWasmLimits(module(imports, memory(1, 1, 2)))).toEqual({ ok: false, reason: 'the module imports something' })
  })

  it('accepts an import section that imports nothing', () => {
    expect(checkWasmLimits(module(section(2, [0]), memory(1, 1, 2))).ok).toBe(true)
  })

  it('refuses a module with no memory, and one with two', () => {
    expect(checkWasmLimits(module()).ok).toBe(false)
    expect(checkWasmLimits(module(section(5, [2, 1, 1, 2, 1, 1, 2]))).ok).toBe(false)
  })

  it('refuses a table without a bounded maximum and accepts a bounded one', () => {
    expect(checkWasmLimits(module(section(4, [1, 0x70, 0, 1]), memory(1, 1, 2))).ok).toBe(false)
    expect(checkWasmLimits(module(section(4, [1, 0x70, 1, 1, 8]), memory(1, 1, 2))).ok).toBe(true)
    expect(checkWasmLimits(module(section(4, [1, 0x70, 1, 1, 0x91, 0x4e]), memory(1, 1, 2))).ok).toBe(false)
  })

  describe('a table of a typed reference', () => {
    const withTable = (...content: number[]): Uint8Array => module(section(4, [1, ...content]), memory(1, 1, 2))

    it('refuses one that declares no maximum, though its heap type index looks like a flags byte', () => {
      expect(checkWasmLimits(withTable(0x63, 0x01, 0x00, 0x05)).ok).toBe(false)
      expect(checkWasmLimits(withTable(0x64, 0x01, 0x00, 0x05)).ok).toBe(false)
    })

    it('refuses one whose maximum is above 10,000, though the bytes after a misread flags would pass', () => {
      expect(checkWasmLimits(withTable(0x63, 0x01, 0x01, 0x05, 0xc0, 0x84, 0x3d)).ok).toBe(false)
    })

    it('accepts one with a bounded maximum, whether its heap type is an index, a multi-byte index or an abstract type', () => {
      expect(checkWasmLimits(withTable(0x63, 0x00, 0x01, 0x05, 0x08)).ok).toBe(true)
      expect(checkWasmLimits(withTable(0x63, 0x80, 0x01, 0x01, 0x05, 0x08)).ok).toBe(true)
      expect(checkWasmLimits(withTable(0x63, 0x70, 0x01, 0x05, 0x08)).ok).toBe(true)
      expect(checkWasmLimits(withTable(0x64, 0x00, 0x01, 0x05, 0x08)).ok).toBe(true)
    })

    it('refuses a heap type that never ends', () => {
      expect(checkWasmLimits(withTable(0x63, 0x80, 0x80, 0x80, 0x80, 0x80, 0x01, 0x05, 0x08)).ok).toBe(false)
    })
  })

  it('accepts a table of externref with a bounded maximum', () => {
    expect(checkWasmLimits(module(section(4, [1, 0x6f, 1, 1, 8]), memory(1, 1, 2))).ok).toBe(true)
  })

  it('refuses a table with an initialiser and a table of a type that is not a reference', () => {
    expect(checkWasmLimits(module(section(4, [1, 0x40, 0x00, 0x70, 1, 1, 8, 0x41, 0x00, 0x0b]), memory(1, 1, 2))).ok).toBe(false)
    expect(checkWasmLimits(module(section(4, [1, 0x7f, 1, 1, 8]), memory(1, 1, 2))).ok).toBe(false)
  })

  it('refuses a table section with bytes left after its tables', () => {
    expect(checkWasmLimits(module(section(4, [1, 0x70, 1, 1, 8, 0x70, 0, 5]), memory(1, 1, 2))).ok).toBe(false)
  })

  it('refuses bytes that are not a module, a truncated section and an oversized file', () => {
    expect(checkWasmLimits(Uint8Array.from([1, 2, 3])).ok).toBe(false)
    expect(checkWasmLimits(Uint8Array.from([...HEADER, 5, 9, 1])).ok).toBe(false)
    expect(checkWasmLimits(Uint8Array.from([...HEADER, 5, 2, 1])).ok).toBe(false)
    expect(checkWasmLimits(new Uint8Array(MAX_DECODER_BYTES + 1)).ok).toBe(false)
  })

  it('skips sections it does not care about', () => {
    expect(checkWasmLimits(module(section(0, [1, 0x61]), section(1, [0]), memory(1, 1, 2))).ok).toBe(true)
  })
})
