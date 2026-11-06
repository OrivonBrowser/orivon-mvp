import { describe, expect, it } from 'vitest'
import { bytesToHex } from 'viem'
import { contentOfCode, decodeFile, encodeFile } from '../file.js'
import { EthfsRefused } from '../refused.js'
import { MAINNET_FILES } from './vectors.test-helpers.js'

const ONE = '0x' + '11'.repeat(20)

function encoded (): Uint8Array {
  return encodeFile({ size: 5, slices: [{ pointer: ONE, start: 1, end: 6 }] })
}

function mutated (at: number, value: number): Uint8Array {
  const bytes = encoded().slice()
  bytes[at] = value
  return bytes
}

function reason (fn: () => unknown): string | undefined {
  try {
    fn()
  } catch (error) {
    return error instanceof EthfsRefused ? error.reason : 'other'
  }
  return undefined
}

describe('the File of a real mainnet data contract', () => {
  for (const file of MAINNET_FILES) {
    it(`decodes ${file.filename} and encodes back to the same bytes`, () => {
      const content = contentOfCode(file.fileCode, 'the File')
      const decoded = decodeFile(content)
      expect(decoded.size).toBe(file.size)
      expect(decoded.slices.length).toBe(file.sliceCodes.size)
      for (const slice of decoded.slices) {
        expect(slice.start).toBe(1)
        expect(file.sliceCodes.has(slice.pointer)).toBe(true)
        expect(slice.end).toBe((file.sliceCodes.get(slice.pointer) as Uint8Array).length)
      }
      expect(bytesToHex(encodeFile(decoded))).toBe(bytesToHex(content))
    })
  }
})

describe('decodeFile', () => {
  it('reads what encodeFile writes', () => {
    expect(decodeFile(encoded())).toEqual({ size: 5, slices: [{ pointer: ONE, start: 1, end: 6 }] })
  })

  it('refuses a layout the FileStore does not write', () => {
    expect(reason(() => decodeFile(encoded().subarray(0, 200)))).toBe('malformed-file')
    expect(reason(() => decodeFile(new Uint8Array(0)))).toBe('malformed-file')
    expect(reason(() => decodeFile(new Uint8Array([...encoded(), 0])))).toBe('malformed-file')
    expect(reason(() => decodeFile(mutated(31, 0x40)))).toBe('malformed-file')
    expect(reason(() => decodeFile(mutated(95, 0x80)))).toBe('malformed-file')
    expect(reason(() => decodeFile(mutated(127, 2)))).toBe('malformed-file')
  })

  it('refuses a word wider than its field', () => {
    expect(reason(() => decodeFile(mutated(128, 1)))).toBe('malformed-file')
    expect(reason(() => decodeFile(mutated(160 + 3, 1)))).toBe('malformed-file')
    expect(reason(() => decodeFile(mutated(192 + 3, 1)))).toBe('malformed-file')
    expect(reason(() => decodeFile(mutated(32, 1)))).toBe('malformed-file')
  })

  it('refuses a size that is not a safe integer', () => {
    const bytes = encoded().slice()
    bytes[32 + 24] = 0x80
    expect(reason(() => decodeFile(bytes))).toBe('malformed-file')
  })
})

describe('contentOfCode', () => {
  it('strips the STOP byte and refuses code without one', () => {
    expect(contentOfCode(new Uint8Array([0, 7, 8]), 'x')).toEqual(new Uint8Array([7, 8]))
    expect(reason(() => contentOfCode(new Uint8Array([1, 7]), 'x'))).toBe('mismatch')
    expect(reason(() => contentOfCode(new Uint8Array(), 'x'))).toBe('mismatch')
  })
})
