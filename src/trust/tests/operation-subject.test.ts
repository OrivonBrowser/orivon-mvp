import { describe, expect, it } from 'vitest'
import { caip10For, isCaip10 } from '../operation-subject.js'

const TOKEN = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'
const LOWER = '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48'

describe('caip10For', () => {
  it('names an EVM contract by chain number and lowercases its address', () => {
    expect(caip10For({ chainId: 1, address: TOKEN })).toBe(`eip155:1:${LOWER}`)
    expect(caip10For({ chainId: 8453, address: LOWER })).toBe(`eip155:8453:${LOWER}`)
  })

  it('reads a chain given as CAIP-2 or as a decimal string the same way as the number', () => {
    const want = `eip155:10:${LOWER}`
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
    expect(isCaip10(`eip155:1:${LOWER}`)).toBe(true)
    expect(isCaip10(`eip155:137:${LOWER}`)).toBe(true)
  })

  it.each([
    ['a checksummed address', `eip155:1:${TOKEN}`],
    ['no chain', `eip155::${LOWER}`],
    ['a chain with a leading zero', `eip155:01:${LOWER}`],
    ['another namespace', `bip122:000000000019d6689c085ae165831e93:${LOWER}`],
    ['a second colon in the reference', `eip155:1:1:${LOWER}`],
    ['no address', 'eip155:1'],
    ['a chain id too long to be safe', `eip155:${'9'.repeat(17)}:${LOWER}`],
    ['a trailing newline', `eip155:1:${LOWER}\n`]
  ])('refuses %s', (_why, id) => {
    expect(isCaip10(id)).toBe(false)
  })
})
