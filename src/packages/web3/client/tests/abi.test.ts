import { describe, expect, it } from 'vitest'
import { decode, decodeRevert, decodeTypes } from '../abi-decode.js'
import { AbiError, encode, encodeCall, parseType, selector, splitSignature, typeName } from '../abi.js'
import { fromHex, toHex } from '../bytes.js'
import { isHexAddress, toChecksumAddress } from '../eth-address.js'
import { decodeResourceAnswer } from '../resource.js'
import { word } from './synthetic.test-helpers.js'

// Every expected value below was produced by Foundry's cast (abi-encode, sig, calldata).
const ALICE = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8'
const hex = (bytes: Uint8Array) => '0x' + toHex(bytes)

const SIGNED = '0xfffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffbffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff000000000000000000000000000000000000000000000000000000000000012c'
const FIXED_STATIC = '0x000000000000000000000000000000000000000000000000000000000000000100000000000000000000000000000000000000000000000000000000000000020000000000000000000000000000000000000000000000000000000000000001'
const FIXED_DYNAMIC = '0x00000000000000000000000000000000000000000000000000000000000000400000000000000000000000000000000000000000000000000000000000000007000000000000000000000000000000000000000000000000000000000000004000000000000000000000000000000000000000000000000000000000000000800000000000000000000000000000000000000000000000000000000000000001610000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000026263000000000000000000000000000000000000000000000000000000000000'
const NESTED = '0x0000000000000000000000000000000000000000000000000000000000000080ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000010000000000000000000000000000000000000000000000000000000000000002000000000000000000000000000000000000000000000000000000000000004000000000000000000000000000000000000000000000000000000000000000c00000000000000000000000000000000000000000000000000000000000000001000000000000000000000000000000000000000000000000000000000000004000000000000000000000000000000000000000000000000000000000000000017800000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000200000000000000000000000000000000000000000000000000000000000000400000000000000000000000000000000000000000000000000000000000000002797a000000000000000000000000000000000000000000000000000000000000'
const BYTES_MIX = '0x0000000000000000000000000000000000000000000000000000000000000060aabbcc000000000000000000000000000000000000000000000000000000000000000000000000000000000070997970c51812dc3a010c7d01b50e0d17dc79c80000000000000000000000000000000000000000000000000000000000000004deadbeef00000000000000000000000000000000000000000000000000000000'

describe('parsing a type', () => {
  it.each([
    ['uint', 'uint256'], ['int', 'int256'], ['uint8', 'uint8'], ['int128', 'int128'], ['bytes32', 'bytes32'], ['bytes1', 'bytes1'],
    ['address', 'address'], ['bool', 'bool'], ['string', 'string'], ['bytes', 'bytes'], ['uint256[]', 'uint256[]'], ['int8[3]', 'int8[3]'],
    ['(uint256,string)[]', '(uint256,string)[]'], ['uint8[2][3]', 'uint8[2][3]'], ['((uint8,bool),bytes)', '((uint8,bool),bytes)']
  ])('reads %s as %s', (text, canonical) => {
    expect(typeName(parseType(text))).toBe(canonical)
  })

  it.each([
    'uint7', 'uint264', 'uint0', 'int9', 'bytes0', 'bytes33', 'fixed128x18', 'function', 'uint8[0]', `uint8[${65_537}]`, '()', '(uint8,)', '(,uint8)', 'tuple', '', 'Uint8', 'uint 8'
  ])('refuses %j', (text) => {
    expect(() => parseType(text)).toThrow(AbiError)
  })

  it('refuses a type nested past the depth limit, without recursing without end', () => {
    expect(() => parseType('('.repeat(9) + 'uint8' + ')'.repeat(9))).toThrow('nested too deep')
    expect(() => parseType('('.repeat(40_000) + 'uint8' + ')'.repeat(40_000))).toThrow(AbiError)
    expect(() => parseType('uint8' + '[]'.repeat(20))).toThrow('nested too deep')
  })
})

describe('encoding', () => {
  it('encodes signed integers as two\'s complement and refuses one that does not fit', () => {
    expect(hex(encode(['int8', 'int256', 'int16'], [-5, -1n, '300']))).toBe(SIGNED)
    expect(() => encode(['int8'], [128])).toThrow('does not fit int8')
    expect(() => encode(['int8'], [-129])).toThrow('does not fit int8')
    expect(hex(encode(['int8'], [-128]))).toBe('0x' + 'ff'.repeat(31) + '80')
    expect(() => encode(['uint8'], [-1])).toThrow('does not fit uint8')
    expect(() => encode(['uint8'], [256])).toThrow('does not fit uint8')
  })

  it('encodes a fixed array inline when it holds static values, and by offset when it holds dynamic ones', () => {
    expect(hex(encode(['uint256[2]', 'bool'], [[1, 2], true]))).toBe(FIXED_STATIC)
    expect(hex(encode(['string[2]', 'uint8'], [['a', 'bc'], 7]))).toBe(FIXED_DYNAMIC)
    expect(() => encode(['uint8[2]'], [[1]])).toThrow('not 2 items')
  })

  it('encodes tuples, dynamic arrays and signed arrays', () => {
    expect(hex(encode(['(uint256,string)[]', 'int8[3]'], [[[1, 'x'], [2, 'yz']], [-1, 0, 1]]))).toBe(NESTED)
  })

  it('encodes bytes, fixed bytes and an address in any case, and refuses a wrong length', () => {
    expect(hex(encode(['bytes', 'bytes3', 'address'], ['0xdeadbeef', '0xaabbcc', ALICE.toLowerCase()]))).toBe(BYTES_MIX)
    expect(hex(encode(['bytes'], ['0x']))).toBe('0x' + word(32) + word(0))
    expect(() => encode(['bytes3'], ['0xaabb'])).toThrow('not 3 bytes')
    expect(() => encode(['address'], ['0x1234'])).toThrow('not an address')
    expect(() => encode(['bool'], [1])).toThrow('not a bool')
    expect(() => encode(['string'], [5])).toThrow('not a string')
  })

  it('builds calldata the way cast does', () => {
    expect(hex(selector('balanceOf(address)'))).toBe('0x70a08231')
    expect(hex(selector('request(string[],(string,string)[])'))).toBe('0x1374c460')
    expect(hex(selector('levelAndTile(uint256,uint256)'))).toBe('0xd55dd043')
    expect(hex(encodeCall('tokenHTML(uint256)', [9352]))).toBe('0xb79bebaf0000000000000000000000000000000000000000000000000000000000002488')
    expect(hex(encodeCall('balanceOf(address)', ['0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045']))).toBe('0x70a08231000000000000000000000000d8da6bf26964af9d7eed9e03e53415d37aa96045')
    expect(hex(encodeCall('request(string[],(string,string)[])', [[], []]))).toBe('0x1374c4600000000000000000000000000000000000000000000000000000000000000040000000000000000000000000000000000000000000000000000000000000006000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000')
  })

  it('splits a signature at the top level only', () => {
    expect(splitSignature('initialize((address,uint256)[],bytes[])')).toEqual({ name: 'initialize', types: ['(address,uint256)[]', 'bytes[]'] })
    expect(splitSignature('owner()')).toEqual({ name: 'owner', types: [] })
    expect(() => splitSignature('nonsense')).toThrow(AbiError)
  })
})

describe('decoding', () => {
  it('reads back what it wrote', () => {
    expect(decode(['int8', 'int256', 'int16'], fromHex(SIGNED))).toEqual([-5n, -1n, 300n])
    expect(decode(['uint256[2]', 'bool'], fromHex(FIXED_STATIC))).toEqual([[1n, 2n], true])
    expect(decode(['string[2]', 'uint8'], fromHex(FIXED_DYNAMIC))).toEqual([['a', 'bc'], 7n])
    expect(decode(['(uint256,string)[]', 'int8[3]'], fromHex(NESTED))).toEqual([[[1n, 'x'], [2n, 'yz']], [-1n, 0n, 1n]])
    const [bytes, fixed, address] = decode(['bytes', 'bytes3', 'address'], fromHex(BYTES_MIX)) as [Uint8Array, Uint8Array, string]
    expect([hex(bytes), hex(fixed), address]).toEqual(['0xdeadbeef', '0xaabbcc', ALICE])
  })

  it('refuses an int that does not fit its width, a bool that is not 0 or 1, an address with dirty high bytes, and bytesN with dirty padding', () => {
    expect(() => decode(['int8'], fromHex('0x' + word(128)))).toThrow('does not fit int8')
    expect(() => decode(['uint8'], fromHex('0x' + word(256)))).toThrow('too large for uint8')
    expect(() => decode(['bool'], fromHex('0x' + word(2)))).toThrow('neither 0 nor 1')
    expect(() => decode(['address'], fromHex('0x' + '01' + '00'.repeat(31)))).toThrow('non-zero high bytes')
    expect(() => decode(['bytes2'], fromHex('0x' + 'aabb' + '01' + '00'.repeat(29)))).toThrow('non-zero padding')
  })

  it('refuses a short answer, an offset past the answer and a string that is not UTF-8', () => {
    expect(() => decode(['uint256'], new Uint8Array(31))).toThrow('shorter than its own layout')
    expect(() => decode(['bytes'], fromHex('0x' + word(64) + word(0)))).toThrow(AbiError)
    expect(() => decode(['bytes'], fromHex('0x' + word(32) + word(100)))).toThrow(AbiError)
    expect(() => decode(['string'], fromHex('0x' + word(32) + word(1) + 'ff'.padEnd(64, '0')))).toThrow('not UTF-8')
  })

  it('refuses a list longer than the answer and a fixed array that does not fit', () => {
    expect(() => decode(['uint256[]'], fromHex('0x' + word(32) + word(1_000_000)))).toThrow(AbiError)
    expect(() => decode(['uint8[65536]'], new Uint8Array(64))).toThrow('longer than the answer')
  })

  it('does not let overlapping offsets multiply a small answer into a large one', () => {
    // An outer list of 600 entries whose offsets all point at one inner list of 600 words: 360000 values from 1.2 KiB.
    const inner = word(600) + word(7).repeat(600)
    const outer = word(32) + word(600) + word(600 * 32).repeat(600) + inner
    const data = fromHex('0x' + outer)
    expect(data.length).toBeLessThan(40_000)
    expect(() => decode(['uint256[][]'], data)).toThrow('more values than the answer can hold')
  })

  describe('with offsets that point many strings at one long one', () => {
    /** A resource-request answer: a header list of N entries that all point at one tuple whose two strings point at one string of L bytes. */
    const crafted = (L: number, N: number) => {
      const body = word(200) + word(96) + word(128) + word(0) + word(N)
      const tupleAt = 32 * N
      const entries = word(tupleAt).repeat(N)
      const tuple = word(64) + word(64)
      const long = word(L) + '61'.repeat(Math.ceil(L / 32) * 32)
      return fromHex('0x' + body + entries + tuple + long)
    }

    it('refuses it, whatever the length: the bytes decoded never pass the bytes of the answer', () => {
      for (const [L, N] of [[8192, 136], [32768, 520], [680_000, 10_600]] as const) {
        const data = crafted(L, N)
        expect(() => decode(['uint16', 'bytes', '(string,string)[]'], data), `L ${String(L)}`).toThrow('more bytes than the answer can hold')
      }
    })

    it('is a bad-answer, not a crash, for a resource-request answer', () => {
      expect(() => decodeResourceAnswer(crafted(32768, 520))).toThrow(expect.objectContaining({ code: 'bad-answer', facts: expect.objectContaining({ reason: 'abi' }) }))
    })

    it('copies a long string as often as the answer pays for it and no more', () => {
      // A list of two offsets to one 4096-byte string: the answer is 4.2 KiB and would decode to 8 KiB.
      const data = fromHex('0x' + word(32) + word(2) + word(64) + word(64) + word(4096) + '61'.repeat(4096))
      expect(data.length).toBeLessThan(4300)
      expect(() => decode(['string[]'], data)).toThrow('more bytes than the answer can hold')
      // One string alone, nearly as long as the answer, still decodes.
      const one = fromHex('0x' + word(32) + word(4096) + '61'.repeat(4096))
      expect((decode(['string'], one)[0] as string).length).toBe(4096)
      const bytes = fromHex('0x' + word(32) + word(1_048_576 - 64) + '61'.repeat(1_048_576 - 64))
      expect((decode(['bytes'], bytes)[0] as Uint8Array).length).toBe(1_048_576 - 64)
    })
  })

  it('refuses a deep type before it decodes anything', () => {
    expect(() => decodeTypes([parseType('uint8[2][2][2][2]')], new Uint8Array(32))).toThrow(AbiError)
  })
})

describe('addresses and reverts', () => {
  it('checksums an address (EIP-55) and accepts any case in a URL', () => {
    expect(toChecksumAddress('0xd8da6bf26964af9d7eed9e03e53415d37aa96045')).toBe('0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045')
    expect(isHexAddress('0xD8DA6BF26964AF9D7EED9E03E53415D37AA96045')).toBe(true)
    expect(isHexAddress('0xd8da6bf26964af9d7eed9e03e53415d37aa9604')).toBe(false)
    expect(isHexAddress(5)).toBe(false)
  })

  it('reads a revert: Error(string), Panic, a custom error and nothing', () => {
    const reason = fromHex('0x08c379a0' + word(32).slice(0) + word(4) + '6e6f706500000000000000000000000000000000000000000000000000000000')
    expect(decodeRevert(reason)).toEqual({ kind: 'reason', reason: 'nope' })
    expect(decodeRevert(fromHex('0x4e487b71' + word(0x11)))).toEqual({ kind: 'panic', code: 0x11n })
    expect(decodeRevert(fromHex('0xfbb51e04'))).toEqual({ kind: 'custom', selector: '0xfbb51e04', data: new Uint8Array(0) })
    expect(decodeRevert(new Uint8Array(0))).toEqual({ kind: 'empty' })
    expect(decodeRevert(fromHex('0x08c379a0ff'))).toMatchObject({ kind: 'custom', selector: '0x08c379a0' })
  })
})
