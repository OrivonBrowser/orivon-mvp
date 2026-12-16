import { describe, expect, it } from 'vitest'
import { POINTER_SALT, SINGLETON_FACTORY } from '../file-store.js'
import { codeHasPointer, initcodeOf, pointerOf } from '../pointer.js'
import { MAINNET_FILES } from './vectors.test-helpers.js'

describe('pointers of real mainnet data contracts', () => {
  for (const file of MAINNET_FILES) {
    it(`recomputes the File pointer and every chunk pointer of ${file.filename}`, () => {
      expect(codeHasPointer(file.fileCode, file.pointer)).toBe(true)
      expect(file.sliceCodes.size).toBeGreaterThan(0)
      for (const [pointer, code] of file.sliceCodes) expect(codeHasPointer(code, pointer)).toBe(true)
    })

    it(`does not recompute a pointer from changed code, for ${file.filename}`, () => {
      const flipped = file.fileCode.slice()
      flipped[flipped.length - 1] = (flipped[flipped.length - 1] as number) ^ 1
      expect(codeHasPointer(flipped, file.pointer)).toBe(false)
      expect(codeHasPointer(file.fileCode.subarray(0, file.fileCode.length - 1), file.pointer)).toBe(false)
    })
  }
})

describe('the creation code', () => {
  it('is the data-contract constructor with the content length plus the STOP byte', () => {
    const initcode = initcodeOf(new Uint8Array([0xaa, 0xbb, 0xcc]))
    expect(Buffer.from(initcode).toString('hex')).toBe('6100048060' + '0a3d393df300' + 'aabbcc')
  })

  it('writes a length above 255 in two bytes', () => {
    const initcode = initcodeOf(new Uint8Array(300))
    expect(initcode.subarray(0, 3)).toEqual(new Uint8Array([0x61, 0x01, 0x2d]))
    expect(initcode.length).toBe(11 + 300)
  })

  it('refuses content that cannot be one data contract', () => {
    expect(() => initcodeOf(new Uint8Array(0x6000 - 1))).not.toThrow()
    expect(() => initcodeOf(new Uint8Array(0x6000))).toThrow(RangeError)
  })
})

describe('pointerOf', () => {
  it('is the CREATE2 address of the singleton factory, the EthFS salt and the creation code', () => {
    expect(POINTER_SALT).toBe('0x4574684653000000000000000000000000000000000000000000000000000000')
    expect(SINGLETON_FACTORY).toBe('0x914d7fec6aac8cd542e72bca78b30650d45643d7')
    expect(pointerOf(new Uint8Array([1, 2, 3]))).toMatch(/^0x[0-9a-f]{40}$/)
  })

  it('differs for different content and for a different deployer', () => {
    const a = pointerOf(new Uint8Array([1]))
    expect(pointerOf(new Uint8Array([2]))).not.toBe(a)
    expect(pointerOf(new Uint8Array([1]), '0x0000000000000000000000000000000000000001')).not.toBe(a)
  })

  it('rejects code that is not a STOP byte and content', () => {
    expect(codeHasPointer(new Uint8Array(), pointerOf(new Uint8Array()))).toBe(false)
    expect(codeHasPointer(new Uint8Array([1, 2]), pointerOf(new Uint8Array([2])))).toBe(false)
    expect(codeHasPointer(new Uint8Array([0, 2]), pointerOf(new Uint8Array([2])))).toBe(true)
  })
})
