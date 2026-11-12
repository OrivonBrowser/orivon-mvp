import { keccak_256 } from '@noble/hashes/sha3.js'
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js'
import { describe, expect, it } from 'vitest'
import { evmcodeFor } from '../../../trust/operation-subject.js'
import { CLONE_BYTES, codeShapeHash } from '../code-shape.js'

const HEAD = '363d3d373d3d3d363d73'
const TAIL = '5af43d82803e903d91602b57fd5bf3'
const DELEGATE = '8e77da0dab32efcc1c75e0bd0e17680ebe0b1414'
const CLONE = HEAD + DELEGATE + TAIL
const IMPLEMENTATION = 'faa23592aca10a6d8875b18ea86954e8eb6d8d72'
const SLOT = hexToBytes(IMPLEMENTATION.padStart(64, '0'))

const hashOf = (hex: string): string => bytesToHex(keccak_256(hexToBytes(hex)))
const shapeOf = (hex: string): string | undefined => {
  const hash = codeShapeHash(hexToBytes(hex))
  return hash === undefined ? undefined : bytesToHex(hash)
}

describe('codeShapeHash', () => {
  it('is the hash of the 45 bytes of a minimal proxy, whatever is appended after them', () => {
    expect(CLONE.length / 2).toBe(CLONE_BYTES)
    expect(shapeOf(CLONE)).toBe(hashOf(CLONE))
    expect(shapeOf(CLONE + 'ab'.repeat(32))).toBe(hashOf(CLONE))
    expect(shapeOf(CLONE + 'cd'.repeat(32))).toBe(shapeOf(CLONE + 'ab'.repeat(32)))
    expect(shapeOf(CLONE + 'ab')).toBe(hashOf(CLONE))
  })

  it('names the delegate: two proxies of different contracts do not share a shape', () => {
    const other = HEAD + '11'.repeat(20) + TAIL
    expect(shapeOf(other)).not.toBe(shapeOf(CLONE))
    expect(shapeOf(other)).toBe(hashOf(other))
  })

  it('is the hash of the whole code of anything else', () => {
    const plain = '6080604052348015600e575f5ffd5b50'.repeat(8)
    expect(shapeOf(plain)).toBe(hashOf(plain))
    expect(shapeOf(plain + '00')).toBe(hashOf(plain + '00'))
    expect(shapeOf(plain + '00')).not.toBe(shapeOf(plain))
  })

  it('reads a near-clone of 44 bytes as plain code: the whole of it', () => {
    const near = CLONE.slice(0, -2)
    expect(near.length / 2).toBe(CLONE_BYTES - 1)
    expect(shapeOf(near)).toBe(hashOf(near))
    expect(shapeOf(near)).not.toBe(shapeOf(CLONE))
  })

  it.each([
    ['a changed first byte', 'ff' + CLONE.slice(2)],
    ['a changed last byte', CLONE.slice(0, -2) + 'f4'],
    ['a changed byte of the head', CLONE.slice(0, 8) + '00' + CLONE.slice(10)],
    ['a changed byte of the tail', CLONE.slice(0, 70) + '00' + CLONE.slice(72)]
  ])('reads %s as plain code', (_why, code) => {
    expect(shapeOf(code + 'ab'.repeat(32))).toBe(hashOf(code + 'ab'.repeat(32)))
  })

  it('does not read a clone that starts after the first byte', () => {
    const shifted = '00' + CLONE
    expect(shapeOf(shifted)).toBe(hashOf(shifted))
  })

  it('has no shape for no code', () => {
    expect(codeShapeHash(new Uint8Array(0))).toBeUndefined()
  })

  it('does not change the bytes it was given', () => {
    const code = hexToBytes(CLONE + 'ab'.repeat(32))
    codeShapeHash(code)
    expect(bytesToHex(code)).toBe(CLONE + 'ab'.repeat(32))
  })
})

describe('the copy identifier of a clone, from its code and its slot', () => {
  it('is the test vector of the provider format: the clone of 0x8e77...1414 whose slot holds 0xfaa2...8d72', () => {
    const shape = codeShapeHash(hexToBytes(CLONE + '5a'.repeat(32)))
    expect(shape).toBeDefined()
    expect(evmcodeFor(1, shape as Uint8Array, SLOT)).toBe(
      'evmcode:eip155:1:0xff57f28f656c69868fdeb4be6c6384dcab4ca2063756ff519b823536d862b82b:0xfaa23592aca10a6d8875b18ea86954e8eb6d8d72'
    )
  })

  it('is the same for two copies whose appended bytes differ, and different for two whose implementation differs', () => {
    const first = codeShapeHash(hexToBytes(CLONE + '01'.repeat(32)))
    const second = codeShapeHash(hexToBytes(CLONE + '02'.repeat(32)))
    expect(evmcodeFor(1, first as Uint8Array, SLOT)).toBe(evmcodeFor(1, second as Uint8Array, SLOT))
    expect(evmcodeFor(1, first as Uint8Array, hexToBytes('11'.repeat(20).padStart(64, '0')))).not.toBe(evmcodeFor(1, second as Uint8Array, SLOT))
  })

  it('is the whole-code hash of a plain contract, which is the account code hash a proof gives', () => {
    const plain = '6080604052348015600e575f5ffd5b50'.repeat(8)
    const shape = codeShapeHash(hexToBytes(plain))
    expect(evmcodeFor(1, shape as Uint8Array, new Uint8Array(32))).toBe(`evmcode:eip155:1:0x${hashOf(plain)}`)
  })
})
