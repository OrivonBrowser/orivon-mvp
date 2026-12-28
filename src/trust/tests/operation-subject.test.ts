import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { caip10For, evmChainNumber, evmcodeFor, isCaip10, isEvmcode } from '../operation-subject.js'

const TOKEN = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'
const LOWER = '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48'

describe('caip10For', () => {
  it('names an EVM contract by chain number and lowercases its address', () => {
    expect(caip10For({ chainId: 1, address: TOKEN })).toBe(`caip10:eip155:1:${LOWER}`)
    expect(caip10For({ chainId: 8453, address: LOWER })).toBe(`caip10:eip155:8453:${LOWER}`)
  })

  it('reads a chain given as CAIP-2 or as a decimal string the same way as the number', () => {
    const want = `caip10:eip155:10:${LOWER}`
    expect(caip10For({ chainId: 'eip155:10', address: TOKEN })).toBe(want)
    expect(caip10For({ chainId: '10', address: TOKEN })).toBe(want)
    expect(caip10For({ chainId: 10, address: TOKEN })).toBe(want)
  })

  it.each([
    ['a chain of another namespace', 'bip122:000000000019d6689c085ae165831e93'],
    ['a hex chain id', '0x1'],
    ['a chain id with a leading zero', '01'],
    ['an empty chain id', ''],
    ['a doubled namespace', 'eip155:eip155:1'],
    ['chain zero', 0],
    ['a negative chain', -1],
    ['a fractional chain', 1.5],
    ['a chain past the safe integers', 2 ** 53],
    ['not a number', Number.NaN]
  ])('has no subject for %s', (_why, chainId) => {
    expect(caip10For({ chainId, address: TOKEN })).toBeUndefined()
  })

  it.each([
    ['no 0x prefix', LOWER.slice(2)],
    ['too short', LOWER.slice(0, -1)],
    ['too long', `${LOWER}0`],
    ['a non-hex digit', `${LOWER.slice(0, -1)}g`],
    ['an ENS name', 'vitalik.eth'],
    ['padding', ` ${LOWER}`],
    ['empty', '']
  ])('has no subject for an address with %s', (_why, address) => {
    expect(caip10For({ chainId: 1, address })).toBeUndefined()
  })
})

describe('isCaip10', () => {
  it('accepts only the form caip10For writes', () => {
    expect(isCaip10(`caip10:eip155:1:${LOWER}`)).toBe(true)
    expect(isCaip10(`caip10:eip155:137:${LOWER}`)).toBe(true)
  })

  it.each([
    ['no type prefix', `eip155:1:${LOWER}`],
    ['a checksummed address', `caip10:eip155:1:${TOKEN}`],
    ['no chain', `caip10:eip155::${LOWER}`],
    ['a chain with a leading zero', `caip10:eip155:01:${LOWER}`],
    ['another namespace', `caip10:bip122:000000000019d6689c085ae165831e93:${LOWER}`],
    ['a second colon in the reference', `caip10:eip155:1:1:${LOWER}`],
    ['no address', 'caip10:eip155:1'],
    ['a chain id too long to be safe', `caip10:eip155:${'9'.repeat(17)}:${LOWER}`],
    ['a trailing newline', `caip10:eip155:1:${LOWER}\n`],
    ['the prefix twice', `caip10:caip10:eip155:1:${LOWER}`],
    ['the prefix in capitals', `CAIP10:eip155:1:${LOWER}`]
  ])('refuses %s', (_why, id) => {
    expect(isCaip10(id)).toBe(false)
  })
})

describe('the bucket an operation is filed in', () => {
  it('hashes the whole identifier with its type prefix: the test vector of the provider format', () => {
    const id = caip10For({ chainId: 1, address: '0x27264C6AE4ec65fD14C0FB55C2Dc71eAa8956Cb4' })
    expect(id).toBe('caip10:eip155:1:0x27264c6ae4ec65fd14c0fb55c2dc71eaa8956cb4')
    const digest = createHash('sha256').update(id ?? '', 'utf8').digest('hex')
    expect(digest.slice(0, 8)).toBe('a52f4ff0')
    expect(digest.slice(0, 2)).toBe('a5')
  })
})

const bytes = (hex: string): Uint8Array => Uint8Array.from(Buffer.from(hex, 'hex'))
const word = (address: string): Uint8Array => bytes(address.padStart(64, '0'))

/** The code-shape hash of the minimal-proxy head that names `0x8e77...1414`, and the implementation a copy's own slot holds. */
const CLONE_SHAPE = 'ff57f28f656c69868fdeb4be6c6384dcab4ca2063756ff519b823536d862b82b'
const IMPLEMENTATION = 'faa23592aca10a6d8875b18ea86954e8eb6d8d72'
const VECTOR = `evmcode:eip155:1:0x${CLONE_SHAPE}:0x${IMPLEMENTATION}`
const EMPTY_CODE_HASH = 'c5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470'

describe('evmcodeFor', () => {
  it('writes the copy identifier of the test vector: the code-shape hash, then the implementation in the slot', () => {
    expect(evmcodeFor(1, bytes(CLONE_SHAPE), word(IMPLEMENTATION))).toBe(VECTOR)
  })

  it('files the vector in the bucket the provider format lists for it', () => {
    const digest = createHash('sha256').update(VECTOR, 'utf8').digest('hex')
    expect(digest.slice(0, 8)).toBe('c7727d07')
    expect(digest.slice(0, 2)).toBe('c7')
  })

  it('leaves the implementation out when the slot is zero', () => {
    expect(evmcodeFor(1, bytes(CLONE_SHAPE), new Uint8Array(32))).toBe(`evmcode:eip155:1:0x${CLONE_SHAPE}`)
  })

  it('reads the chain as caip10For does', () => {
    const want = `evmcode:eip155:10:0x${CLONE_SHAPE}`
    expect(evmcodeFor('eip155:10', bytes(CLONE_SHAPE), new Uint8Array(32))).toBe(want)
    expect(evmcodeFor('10', bytes(CLONE_SHAPE), new Uint8Array(32))).toBe(want)
    expect(evmcodeFor(10, bytes(CLONE_SHAPE), new Uint8Array(32))).toBe(want)
  })

  it.each([
    ['a chain of another namespace', 'bip122:000000000019d6689c085ae165831e93'],
    ['a chain id with a leading zero', '01'],
    ['chain zero', 0],
    ['a fractional chain', 1.5],
    ['not a number', Number.NaN]
  ])('has no identifier for %s', (_why, chainId) => {
    expect(evmcodeFor(chainId, bytes(CLONE_SHAPE), new Uint8Array(32))).toBeUndefined()
  })

  it.each([
    ['any of the upper twelve bytes set (the first)', `01${'00'.repeat(11)}${IMPLEMENTATION}`],
    ['any of the upper twelve bytes set (the last)', `${'00'.repeat(11)}01${IMPLEMENTATION}`],
    ['a full word of ones', 'ff'.repeat(32)],
    ['dirt above a zero address', `${'00'.repeat(11)}01${'00'.repeat(20)}`]
  ])('fails closed on a slot word with %s', (_why, hex) => {
    expect(evmcodeFor(1, bytes(CLONE_SHAPE), bytes(hex))).toBeUndefined()
  })

  it.each([
    ['31 bytes', new Uint8Array(31)],
    ['33 bytes', new Uint8Array(33)],
    ['none', new Uint8Array(0)]
  ])('has no identifier for a slot word of %s', (_why, slot) => {
    expect(evmcodeFor(1, bytes(CLONE_SHAPE), slot)).toBeUndefined()
  })

  it.each([
    ['31 bytes', new Uint8Array(31).fill(7)],
    ['33 bytes', new Uint8Array(33).fill(7)],
    ['none', new Uint8Array(0)],
    ['the hash of no code (an account with none)', bytes(EMPTY_CODE_HASH)],
    ['the zero hash (an account that does not exist)', new Uint8Array(32)]
  ])('has no identifier for a code-shape hash of %s', (_why, hash) => {
    expect(evmcodeFor(1, hash, new Uint8Array(32))).toBeUndefined()
  })

  it('writes the whole-code hash of a plain contract the same way, with or without a slot', () => {
    const hash = '1111111111111111111111111111111111111111111111111111111111111111'
    expect(evmcodeFor(1, bytes(hash), new Uint8Array(32))).toBe(`evmcode:eip155:1:0x${hash}`)
    expect(evmcodeFor(1, bytes(hash), word(IMPLEMENTATION))).toBe(`evmcode:eip155:1:0x${hash}:0x${IMPLEMENTATION}`)
  })

  it('does not change the bytes it was given', () => {
    const hash = bytes(CLONE_SHAPE)
    const slot = word(IMPLEMENTATION)
    evmcodeFor(1, hash, slot)
    expect(hash).toEqual(bytes(CLONE_SHAPE))
    expect(slot).toEqual(word(IMPLEMENTATION))
  })

  it('writes an identifier isEvmcode accepts', () => {
    expect(isEvmcode(evmcodeFor(8453, bytes(CLONE_SHAPE), word(IMPLEMENTATION)) ?? '')).toBe(true)
    expect(isEvmcode(evmcodeFor(8453, bytes(CLONE_SHAPE), new Uint8Array(32)) ?? '')).toBe(true)
  })
})

describe('isEvmcode', () => {
  const HASH = `0x${CLONE_SHAPE}`
  it('accepts only the forms evmcodeFor writes', () => {
    expect(isEvmcode(VECTOR)).toBe(true)
    expect(isEvmcode(`evmcode:eip155:1:${HASH}`)).toBe(true)
    expect(isEvmcode(`evmcode:eip155:137:${HASH}:0x${IMPLEMENTATION}`)).toBe(true)
  })

  it.each([
    ['no type prefix', `eip155:1:${HASH}`],
    ['a hash in capitals', `evmcode:eip155:1:0x${CLONE_SHAPE.toUpperCase()}`],
    ['an implementation in capitals', `evmcode:eip155:1:${HASH}:0x${IMPLEMENTATION.toUpperCase()}`],
    ['a hash of 63 digits', `evmcode:eip155:1:${HASH.slice(0, -1)}`],
    ['a hash of 65 digits', `evmcode:eip155:1:${HASH}0`],
    ['an implementation of 39 digits', `evmcode:eip155:1:${HASH}:0x${IMPLEMENTATION.slice(0, -1)}`],
    ['an implementation of 41 digits', `evmcode:eip155:1:${HASH}:0x${IMPLEMENTATION}0`],
    ['an empty implementation', `evmcode:eip155:1:${HASH}:`],
    ['a second implementation', `evmcode:eip155:1:${HASH}:0x${IMPLEMENTATION}:0x${IMPLEMENTATION}`],
    ['no 0x on the hash', `evmcode:eip155:1:${CLONE_SHAPE}`],
    ['no chain', `evmcode:eip155::${HASH}`],
    ['a chain with a leading zero', `evmcode:eip155:01:${HASH}`],
    ['another namespace', `evmcode:bip122:000000000019d6689c085ae165831e93:${HASH}`],
    ['a chain id too long to be safe', `evmcode:eip155:${'9'.repeat(17)}:${HASH}`],
    ['a trailing newline', `${VECTOR}\n`],
    ['the prefix twice', `evmcode:${VECTOR}`],
    ['a caip10 identifier', `caip10:eip155:1:0x${IMPLEMENTATION}`]
  ])('refuses %s', (_why, id) => {
    expect(isEvmcode(id)).toBe(false)
  })

  it('is not mistaken for a caip10 identifier, nor the reverse', () => {
    expect(isCaip10(VECTOR)).toBe(false)
    expect(isEvmcode(`caip10:eip155:1:0x${IMPLEMENTATION}`)).toBe(false)
  })
})

describe('evmChainNumber', () => {
  it('reads a chain as caip10For does: the number, its CAIP-2 name or the decimal text', () => {
    expect(evmChainNumber(1)).toBe(1)
    expect(evmChainNumber('eip155:11155111')).toBe(11_155_111)
    expect(evmChainNumber('10')).toBe(10)
  })

  it.each([0, -1, 1.5, Number.NaN, 2 ** 60, '', '01', '0x1', 'bip122:000000000019d6689c085ae165831e93', 'eip155:'])('has no number for %j', (chainId) => {
    expect(evmChainNumber(chainId)).toBeUndefined()
  })
})
