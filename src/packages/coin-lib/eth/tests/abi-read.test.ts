import { encodeAbiParameters, getAddress, toFunctionSelector } from 'viem'
import type { AbiParameter, Hex } from 'viem'
import { describe, expect, it } from 'vitest'
import { MAX_CALLDATA_BYTES, decodeArguments, parseSignature, selectorOf, typeText } from '../abi-read.js'
import type { AbiType, AbiValue } from '../abi-read.js'

const REGISTER = 'register(string,address,address,bytes32)'
const OWNER = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266'

function types (text: string): readonly AbiType[] {
  const parsed = parseSignature(`f(${text})`)
  if (!parsed.ok) throw new Error(`${text}: ${parsed.reason}`)
  return parsed.types
}

const word = (value: bigint | number): string => BigInt(value).toString(16).padStart(64, '0')
const bytesOf = (...parts: string[]): Uint8Array => Uint8Array.from(Buffer.from(parts.join(''), 'hex'))
const pad = (hex: string): string => hex + '0'.repeat((64 - (hex.length % 64)) % 64)
const refusal = (list: string | readonly AbiType[], data: Uint8Array): string => {
  const result = decodeArguments(typeof list === 'string' ? types(list) : list, data)
  return result.ok ? 'accepted' : result.reason
}

const UINT: AbiType = { kind: 'uint', bits: 256 }
const fixed = (element: AbiType, length: number): AbiType => ({ kind: 'fixed-array', element, length })

/** The viem input a value stands for, so a decoding can be compared with what the encoder was given. */
function plain (value: AbiValue): unknown {
  if ('items' in value) return value.items.map(plain)
  return value.kind === 'bytes' ? `0x${Buffer.from(value.value).toString('hex')}` : value.value
}

function toParam (type: AbiType): AbiParameter {
  switch (type.kind) {
    case 'uint': case 'int': return { type: `${type.kind}${type.bits}` }
    case 'fixed-bytes': return { type: `bytes${type.size}` }
    case 'array': return { ...toParam(type.element), type: `${toParam(type.element).type}[]` } as AbiParameter
    case 'fixed-array': return { ...toParam(type.element), type: `${toParam(type.element).type}[${type.length}]` } as AbiParameter
    case 'tuple': return { type: 'tuple', components: type.components.map(toParam) } as AbiParameter
    default: return { type: type.kind }
  }
}

const encode = (list: readonly AbiType[], values: readonly unknown[]): Uint8Array =>
  Uint8Array.from(Buffer.from(encodeAbiParameters(list.map(toParam), values as never).slice(2), 'hex'))

describe('the signature grammar', () => {
  it('reads the registrar function and gives its selector', () => {
    const parsed = parseSignature(REGISTER)
    expect(parsed).toMatchObject({ ok: true, name: 'register' })
    expect(parsed.ok && parsed.types.map(typeText)).toEqual(['string', 'address', 'address', 'bytes32'])
    expect(selectorOf(REGISTER)).toBe('0x787c7cf2')
    expect(selectorOf(REGISTER)).toBe(toFunctionSelector(REGISTER))
  })

  it.each([
    'f()', '$f_1(uint256)', `${'a'.repeat(64)}()`, 'f(uint8,uint256,int8,int256,bytes1,bytes32,bytes,string,bool,address)',
    'f(uint256[],address[3])', 'f((address,uint256)[])', 'f(((uint8,bool),bytes)[2])', 'f(uint256[1],uint256[64])',
    'f(uint256[][][][])', 'f(((((uint8)))))', 'f((uint8[2][])[])', `f(${'bool,'.repeat(15)}bool)`
  ])('accepts %s and writes it back as it was read', (signature) => {
    const parsed = parseSignature(signature)
    expect(parsed.ok).toBe(true)
    expect(parsed.ok && `${parsed.name}(${parsed.types.map(typeText).join(',')})`).toBe(signature)
  })

  it.each([
    ['signature-too-long', `f((${'uint256,'.repeat(40)}uint8))`],
    ['signature-name', '1f()'], ['signature-name', ''], ['signature-name', '(uint256)'], ['signature-name', `${'a'.repeat(65)}()`], ['signature-name', 'f g()'], ['signature-name', 'f-g()'],
    ['signature-form', 'f'], ['signature-form', 'f(uint256'], ['signature-form', 'f(uint256) '], ['signature-form', 'f(uint256,)'], ['signature-form', 'f(,uint256)'],
    ['signature-form', 'f( uint256)'], ['signature-form', 'f(uint256 x)'], ['signature-form', 'f(uint256))'], ['signature-form', 'f((uint8)'], ['signature-form', 'f(())'],
    ['signature-form', 'f(uint256[)'], ['signature-form', 'f(uint256])'], ['signature-form', 'f(uint256[-1])'], ['signature-form', 'f(uint256['], ['signature-form', 'f(uint256]'], ['signature-form', 'f((uint8]))'], ['signature-form', 'f(uint256,uint8) f()'],
    ['unknown-type', 'f(uint)'], ['unknown-type', 'f(int)'], ['unknown-type', 'f(byte)'], ['unknown-type', 'f(uint7)'], ['unknown-type', 'f(uint264)'], ['unknown-type', 'f(uint0)'],
    ['unknown-type', 'f(uint08)'], ['unknown-type', 'f(bytes0)'], ['unknown-type', 'f(bytes08)'], ['unknown-type', 'f(bytes33)'], ['unknown-type', 'f(fixed128x18)'], ['unknown-type', 'f(function)'],
    ['unknown-type', 'f(tuple)'], ['unknown-type', 'f(Address)'], ['unknown-type', 'f(addressx)'],
    ['array-length', 'f(uint256[0])'], ['array-length', 'f(uint256[65])'], ['array-length', 'f(uint256[100])'], ['array-length', 'f(uint256[1024])'], ['array-length', 'f(uint256[01])'], ['array-length', 'f(uint256[99999999999999999999])'],
    ['too-nested', 'f(uint256[][][][][])'], ['too-nested', 'f((((((uint8))))))'], ['too-nested', 'f((uint8[][])[][])'], ['too-nested', 'f((uint8[2][][])[])'], ['too-nested', 'f((uint8[2][])[][])'],
    ['too-many-types', `f(${'bool,'.repeat(16)}bool)`]
  ])('refuses as %s: %s', (reason, signature) => {
    expect(parseSignature(signature)).toEqual({ ok: false, reason })
  })

  it('counts the length of the whole signature in characters', () => {
    const make = (nameLength: number): string => `${'a'.repeat(nameLength)}((${'uint8,'.repeat(40)}uint8))`
    expect(make(7)).toHaveLength(256)
    expect(parseSignature(make(7)).ok).toBe(true)
    expect(parseSignature(make(8))).toEqual({ ok: false, reason: 'signature-too-long' })
  })
})

describe('the strict decoder, cross-checked against viem', () => {
  const sample: ReadonlyArray<readonly [string, readonly unknown[]]> = [
    ['string,address,address,bytes32', ['qaregister', OWNER, getAddress('0x70997970c51812dc3a010c7d01b50e0d17dc79c8'), `0x${'8c'.repeat(32)}`]],
    ['', []],
    ['uint256,int256,uint8,int8,bool,bool', [(1n << 256n) - 1n, -(1n << 255n), 255n, -128n, true, false]],
    ['bytes1,bytes4,bytes32', ['0xab', '0x01020304', `0x${'ff'.repeat(32)}`]],
    ['bytes,string', ['0x', '']],
    ['bytes,string', [`0x${'cd'.repeat(33)}`, 'héllo ✓ \u{1f600}']],
    ['uint256[],address[2],string[]', [[1n, 2n, 3n], [OWNER, OWNER], ['a', '', 'b']]],
    ['uint256[]', [[]]],
    ['(address,uint256)[],bytes', [[[OWNER, 5n], [OWNER, 6n]], '0x1234']],
    ['(string,uint256),uint8', [['dynamic tuple', 9n], 7n]],
    ['(uint256,(bool,address)),bytes32', [[1n, [true, OWNER]], `0x${'11'.repeat(32)}`]],
    ['string[2][]', [[['a', 'b'], ['c', 'd'], ['e', 'f']]]],
    ['uint256[][][]', [[[[1n], [2n, 3n]], [[]], []]]],
    ['((string,bytes)[],uint8)[2]', [[[[['x', '0x01']], 1n], [[], 2n]]]],
    ['(uint8[2][])[]', [[[[[1n, 2n], [3n, 4n]]], [[]]]]],
    ['uint8[3],bool[2]', [[1n, 2n, 3n], [true, false]]]
  ]

  it.each(sample)('decodes (%s) as viem encoded it', (list, values) => {
    const parsed = types(list)
    const result = decodeArguments(parsed, encode(parsed, values))
    expect(result.ok && result.values.map(plain)).toEqual(values)
  })

  it('keeps the exact integers, the checksummed address and the hex of a fixed byte string', () => {
    const parsed = types('uint256,address,bytes2,int256')
    const result = decodeArguments(parsed, encode(parsed, [(1n << 256n) - 1n, '0x70997970c51812dc3a010c7d01b50e0d17dc79c8', '0xAbCd', -1n]))
    expect(result).toEqual({
      ok: true,
      values: [
        { kind: 'uint', value: (1n << 256n) - 1n }, { kind: 'address', value: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8' },
        { kind: 'fixed-bytes', value: '0xabcd' }, { kind: 'int', value: -1n }
      ]
    })
  })

  it('decodes the same bytes that its own refusal tests start from', () => {
    expect(decodeArguments(types('bytes'), bytesOf(word(32), word(1), pad('aa')))).toEqual({ ok: true, values: [{ kind: 'bytes', value: Uint8Array.of(0xaa) }] })
  })
})

describe('what the decoder refuses', () => {
  it('refuses calldata over the cap, counted with the selector', () => {
    const fits = bytesOf(word(32), word(16_288), pad('00'.repeat(16_288)))
    expect(fits.length + 4).toBeLessThanOrEqual(MAX_CALLDATA_BYTES)
    expect(refusal('bytes', fits)).toBe('accepted')
    expect(refusal('bytes', bytesOf(word(32), word(16_320), pad('00'.repeat(16_320))))).toBe('calldata-too-long')
    expect(refusal('uint256', new Uint8Array(MAX_CALLDATA_BYTES - 3))).toBe('calldata-too-long')
    expect(refusal('uint256', new Uint8Array(MAX_CALLDATA_BYTES - 4))).not.toBe('calldata-too-long')
  })

  it('refuses a head the data does not hold', () => {
    expect(refusal('uint256', new Uint8Array(31))).toBe('short-data')
    expect(refusal('uint256', new Uint8Array(0))).toBe('short-data')
    expect(refusal('uint256,uint256', bytesOf(word(1)))).toBe('short-data')
    expect(refusal([fixed(fixed(fixed(UINT, 1024), 1024), 1024)], new Uint8Array(64))).toBe('short-data')
  })

  it('refuses a string whose padding the data does not hold', () => {
    expect(refusal('bytes', bytesOf(word(32), word(5), 'aabbccddee'))).toBe('short-data')
  })

  it('refuses bytes after the last item, for fixed and for dynamic types', () => {
    expect(refusal('uint256', bytesOf(word(1), word(0)))).toBe('trailing-data')
    expect(refusal('', bytesOf('00'))).toBe('trailing-data')
    expect(refusal('bytes', bytesOf(word(32), word(1), pad('aa'), word(0)))).toBe('trailing-data')
    expect(refusal('uint256[]', bytesOf(word(32), word(1), word(5), '00'))).toBe('trailing-data')
  })

  it('refuses an offset that leaves the data', () => {
    expect(refusal('bytes', bytesOf(word(0x1000), word(0)))).toBe('offset-out-of-range')
    expect(refusal('bytes', bytesOf(word(1n << 255n), word(0)))).toBe('offset-out-of-range')
    expect(refusal('bytes', bytesOf(word(32), word(0)).subarray(0, 40))).toBe('offset-out-of-range')
    expect(refusal('bytes', bytesOf(word(64), word(0)))).toBe('offset-out-of-range')
    expect(refusal('string[]', bytesOf(word(32), word(1), word(0x1000)))).toBe('offset-out-of-range')
  })

  it('refuses an offset that is not where the next item starts, so no two items share bytes', () => {
    expect(refusal('bytes', bytesOf(word(64), word(0), word(0)))).toBe('offset-not-canonical')
    expect(refusal('bytes', bytesOf(word(0), word(0)))).toBe('offset-not-canonical')
    expect(refusal('string,string', bytesOf(word(64), word(64), word(1), pad('61')))).toBe('offset-not-canonical')
    expect(refusal('string,string', bytesOf(word(128), word(64), word(1), pad('61'), word(1), pad('62')))).toBe('offset-not-canonical')
  })

  it('refuses an array of offsets that all point at one nested array, however deep the nesting', () => {
    const shared = (count: number, target: number): string[] => Array.from({ length: count }, () => word(target))
    expect(refusal('uint256[][]', bytesOf(word(32), word(64), ...shared(64, 64 * 32), word(0)))).toBe('offset-not-canonical')
    const outer = bytesOf(word(32), word(64), ...shared(64, 64 * 32), word(64), ...shared(64, 64 * 32), word(0))
    expect(refusal('uint256[][][]', outer)).toBe('offset-not-canonical')
  })

  it('refuses a length the data cannot hold', () => {
    expect(refusal('bytes', bytesOf(word(32), word(1000), pad('00')))).toBe('length-exceeds-data')
    expect(refusal('bytes', bytesOf(word(32), word(1n << 200n)))).toBe('length-exceeds-data')
    expect(refusal('string', bytesOf(word(32), word(33), word(0)))).toBe('length-exceeds-data')
    expect(refusal('uint256[]', bytesOf(word(32), word(1n << 200n)))).toBe('length-exceeds-data')
    expect(refusal('uint256[]', bytesOf(word(32), word(3), word(1), word(2)))).toBe('length-exceeds-data')
    expect(refusal('uint256[][]', bytesOf(word(32), word(2), word(64)))).toBe('length-exceeds-data')
  })

  it('refuses an array of more than 64 items, fixed or dynamic, whatever type it was built from, and takes 64', () => {
    const items = (count: number): string[] => Array.from({ length: count }, (_, index) => word(index))
    expect(refusal('uint256[]', bytesOf(word(32), word(64), ...items(64)))).toBe('accepted')
    expect(refusal('uint256[]', bytesOf(word(32), word(65), ...items(65)))).toBe('too-many-items')
    expect(refusal('uint256[64]', bytesOf(...items(64)))).toBe('accepted')
    expect(refusal([fixed(UINT, 65)], bytesOf(...items(65)))).toBe('too-many-items')
    expect(refusal([fixed(fixed({ kind: 'uint', bits: 8 }, 2), 65)], bytesOf(...items(130)))).toBe('too-many-items')
    expect(refusal([fixed(fixed({ kind: 'uint', bits: 8 }, 65), 2)], bytesOf(...items(130)))).toBe('too-many-items')
    expect(refusal([fixed({ kind: 'string' }, 65)], bytesOf(word(32), word(0)))).toBe('too-many-items')
  })

  it('refuses a string or byte string whose padding is not zero', () => {
    expect(refusal('bytes', bytesOf(word(32), word(1), `aa${'00'.repeat(30)}01`))).toBe('padding')
    expect(refusal('string', bytesOf(word(32), word(1), `61${'ff'.repeat(31)}`))).toBe('padding')
    expect(refusal('bytes', bytesOf(word(32), word(33), `aa${'00'.repeat(31)}bb${'00'.repeat(30)}01`))).toBe('padding')
  })

  it('refuses a string that is not UTF-8', () => {
    expect(refusal('string', bytesOf(word(32), word(1), pad('ff')))).toBe('invalid-utf8')
    expect(refusal('string', bytesOf(word(32), word(2), pad('c328')))).toBe('invalid-utf8')
    expect(refusal('string', bytesOf(word(32), word(3), pad('eda080')))).toBe('invalid-utf8')
    expect(refusal('bytes', bytesOf(word(32), word(1), pad('ff')))).toBe('accepted')
  })

  it('refuses an address, a bool or a number the word does not fit', () => {
    const address = (high: string): Uint8Array => bytesOf(high, '11'.repeat(20))
    expect(refusal('address', address('00'.repeat(12)))).toBe('accepted')
    expect(refusal('address', address(`${'00'.repeat(11)}01`))).toBe('dirty-address')
    expect(refusal('address', address(`01${'00'.repeat(11)}`))).toBe('dirty-address')
    expect(refusal('bool', bytesOf(word(1)))).toBe('accepted')
    expect(refusal('bool', bytesOf(word(2)))).toBe('dirty-bool')
    expect(refusal('bool', bytesOf(word(1n << 255n)))).toBe('dirty-bool')
    expect(refusal('uint8', bytesOf(word(255)))).toBe('accepted')
    expect(refusal('uint8', bytesOf(word(256)))).toBe('dirty-uint')
    expect(refusal('uint248', bytesOf(word(1n << 248n)))).toBe('dirty-uint')
    expect(refusal('uint256', bytesOf(word((1n << 256n) - 1n)))).toBe('accepted')
  })

  it('refuses a signed number that is not sign-extended', () => {
    expect(refusal('int8', bytesOf(word(127)))).toBe('accepted')
    expect(refusal('int8', bytesOf(`${'ff'.repeat(31)}80`))).toBe('accepted')
    expect(refusal('int8', bytesOf(word(128)))).toBe('dirty-int')
    expect(refusal('int8', bytesOf(`${'ff'.repeat(31)}7f`))).toBe('dirty-int')
    expect(refusal('int8', bytesOf(`00${'ff'.repeat(30)}80`))).toBe('dirty-int')
    expect(refusal('int256', bytesOf(`80${'00'.repeat(31)}`))).toBe('accepted')
  })

  it('refuses a fixed byte string with bytes after its length', () => {
    expect(refusal('bytes4', bytesOf(`01020304${'00'.repeat(28)}`))).toBe('accepted')
    expect(refusal('bytes4', bytesOf(`01020304${'00'.repeat(27)}01`))).toBe('dirty-bytes')
    expect(refusal('bytes32', bytesOf('ff'.repeat(32)))).toBe('accepted')
  })

  it('reads an offset inside a nested array from the start of that array, not of the data', () => {
    const strings = (first: number, second: number): Uint8Array => bytesOf(word(32), word(2), word(first), word(second), word(1), pad('61'), word(1), pad('62'))
    expect(decodeArguments(types('string[]'), strings(64, 128))).toMatchObject({ ok: true })
    expect(refusal('string[]', strings(96, 160))).toBe('offset-not-canonical')
  })

  it('keeps a byte order mark that opens a string', () => {
    const result = decodeArguments(types('string'), bytesOf(word(32), word(6), pad(Buffer.from('\ufeffabc').toString('hex'))))
    expect(result).toEqual({ ok: true, values: [{ kind: 'string', value: '\ufeffabc' }] })
  })
})

/** A small seeded generator: the same cases on every run. */
function generator (seed: number): () => number {
  let state = seed
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296
  }
}

describe('the decoder against random types and damaged data', () => {
  const next = generator(7)
  const pick = <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)] as T
  const int = (low: number, high: number): number => low + Math.floor(next() * (high - low + 1))
  const hex = (count: number): string => Array.from({ length: count }, () => int(0, 255).toString(16).padStart(2, '0')).join('')

  function randomType (levels: number): AbiType {
    const roll = next()
    if (levels > 0 && roll < 0.2) return { kind: 'array', element: randomType(levels - 1) }
    if (levels > 0 && roll < 0.3) return { kind: 'fixed-array', element: randomType(levels - 1), length: int(1, 3) }
    if (levels > 0 && roll < 0.45) return { kind: 'tuple', components: Array.from({ length: int(1, 3) }, () => randomType(levels - 1)) }
    const kind = pick(['address', 'bool', 'string', 'bytes', 'uint', 'int', 'fixed-bytes'] as const)
    if (kind === 'uint' || kind === 'int') return { kind, bits: 8 * int(1, 32) }
    return kind === 'fixed-bytes' ? { kind, size: int(1, 32) } : { kind }
  }

  function randomValue (type: AbiType): unknown {
    switch (type.kind) {
      case 'address': return getAddress(`0x${hex(20)}`)
      case 'bool': return next() < 0.5
      case 'string': return pick(['', 'a', 'qaregister', 'héllo ✓', 'x'.repeat(40), '\u{1f600}'.repeat(9)])
      case 'bytes': return `0x${hex(int(0, 70))}`
      case 'uint': return pick([0n, (1n << BigInt(type.bits)) - 1n, BigInt(`0x${hex(type.bits / 8)}`)])
      case 'int': return pick([0n, -1n, (1n << BigInt(type.bits - 1)) - 1n, -(1n << BigInt(type.bits - 1)), BigInt.asIntN(type.bits, BigInt(`0x${hex(type.bits / 8)}`))])
      case 'fixed-bytes': return `0x${hex(type.size)}`
      case 'array': return Array.from({ length: int(0, 3) }, () => randomValue(type.element))
      case 'fixed-array': return Array.from({ length: type.length }, () => randomValue(type.element))
      case 'tuple': return type.components.map(randomValue)
    }
  }

  const cases = Array.from({ length: 400 }, () => {
    const list = Array.from({ length: int(0, 4) }, () => randomType(3))
    return { list, data: encode(list, list.map(randomValue)) }
  }).filter(({ data }) => data.length + 4 <= MAX_CALLDATA_BYTES)

  it('decodes what viem encoded', () => {
    expect(cases.length).toBeGreaterThan(300)
    for (const { list, data } of cases) {
      const result = decodeArguments(list, data)
      expect(result.ok, list.map(typeText).join(',')).toBe(true)
      if (result.ok) expect(encode(list, result.values.map(plain))).toEqual(data)
    }
  })

  it('never throws on damaged data, and accepts only what the encoder would write', () => {
    let refused = 0
    for (const { list, data } of cases) {
      for (let attempt = 0; attempt < 12; attempt++) {
        const damaged = data.slice()
        const kind = attempt % 3
        let candidate = damaged
        if (kind === 0 && damaged.length > 0) damaged[int(0, damaged.length - 1)] = int(0, 255)
        else if (kind === 1) candidate = damaged.subarray(0, int(0, damaged.length))
        else candidate = Uint8Array.from([...damaged, ...Array.from({ length: int(1, 40) }, () => int(0, 255))])
        const result = decodeArguments(list, candidate)
        if (!result.ok) refused += 1
        else expect(encode(list, result.values.map(plain)), list.map(typeText).join(',')).toEqual(candidate)
      }
    }
    expect(refused).toBeGreaterThan(1000)
  })
})
