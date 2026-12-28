import { parseMemo } from '../router.js'
import { describe, expect, it } from 'vitest'
import { BITCOIN_ASSET, ethereumAsset } from '../../../../payments/assets.js'
import { PINNED_TOKENS } from '../../../coin-lib/eth/tokens.js'
import { fromThorUnits, quantized, shortNotationOf, thorAssetOf, thorPairOf, thorQuantum, toThorUnits, toThorUnitsCeil } from '../thorchain-assets.js'
import type { ThorAsset } from '../thorchain-assets.js'
import { expectedFor, limitOf, MAX_OP_RETURN_BYTES, memoMismatch, SLIPPAGE_BPS, swapMemo } from '../thorchain-memo.js'
import { BTC_DESTINATION, ETH_DESTINATION } from './thorchain-support.js'

const asset = (ref: Parameters<typeof thorAssetOf>[0]): ThorAsset => thorAssetOf(ref) as ThorAsset
const BTC = asset(BITCOIN_ASSET)
const ETH = asset(ethereumAsset('mainnet', 'ETH'))
const USDC = asset(ethereumAsset('mainnet', 'USDC'))

describe('the assets THORChain swaps', () => {
  it('spells Bitcoin, Ether and USDC the way a quote and a memo write them', () => {
    expect([BTC.notation, BTC.memoNotation, BTC.decimals]).toEqual(['BTC.BTC', 'BTC.BTC', 8])
    expect([ETH.notation, ETH.memoNotation, ETH.decimals]).toEqual(['ETH.ETH', 'ETH.ETH', 18])
    expect([USDC.notation, USDC.memoNotation, USDC.decimals]).toEqual(['ETH.USDC-0XA0B86991C6218B36C1D19D4A2E9EB0CE3606EB48', 'ETH.USDC-EB48', 6])
    expect(USDC.token?.contract).toBe('0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48')
  })

  it.each([
    ['a test network coin', ethereumAsset('sepolia', 'ETH')],
    ['a test network token', ethereumAsset('sepolia', 'USDC')],
    ['a pinned token THORChain is not asked about', ethereumAsset('mainnet', 'DAI')],
    ['a contract address', { code: 'ETH_0_1', asset: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48' }],
    ['a lower-case symbol', { code: 'ETH_0_1', asset: 'usdc' }],
    ['Lightning', { code: 'LN_0_1', asset: 'BTC' }]
  ])('does not swap %s', (_name, ref) => {
    expect(thorAssetOf(ref)).toBeUndefined()
  })

  it('pairs Bitcoin with the other two and nothing else', () => {
    expect(thorPairOf(BITCOIN_ASSET, ETH.ref)?.to.notation).toBe('ETH.ETH')
    expect(thorPairOf(USDC.ref, BITCOIN_ASSET)?.from.kind).toBe('token')
    expect(thorPairOf(ETH.ref, USDC.ref)).toBeUndefined()
    expect(thorPairOf(BITCOIN_ASSET, BITCOIN_ASSET)).toBeUndefined()
  })

  it('writes the short form of a contract only when the pinned table shows it names that contract alone', () => {
    const usdc = PINNED_TOKENS.find((token) => token.symbol === 'USDC' && token.chainId === 1)
    expect(usdc === undefined ? undefined : shortNotationOf(usdc)).toBe('ETH.USDC-EB48')
    const lookalike = { chainId: 1, contract: '0x000000000000000000000000000000000000eB48', symbol: 'USDC', decimals: 6, source: 'test' }
    expect(shortNotationOf(lookalike)).toBeUndefined()
    expect(shortNotationOf({ ...lookalike, symbol: 'ZZZ' })).toBe('ETH.ZZZ-EB48')
  })
})

describe('THORChain units', () => {
  it('count eight decimals whatever the asset', () => {
    expect(toThorUnits(BTC, 123n)).toBe(123n)
    expect(toThorUnits(ETH, 10n ** 18n)).toBe(10n ** 8n)
    expect(toThorUnits(USDC, 25_000_000n)).toBe(2_500_000_000n)
    expect(fromThorUnits(ETH, 5n * 10n ** 7n)).toBe(5n * 10n ** 17n)
    expect(fromThorUnits(USDC, 2_500_000_099n)).toBe(25_000_000n)
  })

  it('round up to a whole THORChain unit and to a whole unit of the asset', () => {
    expect(toThorUnitsCeil(ETH, 10n ** 10n + 1n)).toBe(2n)
    expect(toThorUnitsCeil(ETH, 10n ** 10n)).toBe(1n)
    expect(toThorUnitsCeil(USDC, 7n)).toBe(700n)
    expect([thorQuantum(BTC), thorQuantum(ETH), thorQuantum(USDC)]).toEqual([1n, 1n, 100n])
    expect(quantized(USDC, 101n)).toBe(200n)
    expect(quantized(USDC, 200n)).toBe(200n)
    expect(quantized(ETH, 101n)).toBe(101n)
  })
})

describe('the limit of a memo', () => {
  it('is the expected output less the tolerance, and the expected output asked for always has a limit of at least the wanted one', () => {
    expect(SLIPPAGE_BPS).toBe(100n)
    expect(limitOf(10_000n)).toBe(9_900n)
    for (const wanted of [1n, 99n, 100n, 101n, 12_345_678n, 10n ** 15n + 7n]) {
      expect(limitOf(expectedFor(wanted)), wanted.toString()).toBeGreaterThanOrEqual(wanted)
      expect(limitOf(expectedFor(wanted) - 1n), wanted.toString()).toBeLessThan(wanted)
    }
  })
})

describe('the memo the browser writes', () => {
  it('names the asset, the destination and the limit and nothing more', () => {
    expect(swapMemo(ETH, ETH_DESTINATION.toLowerCase(), 4_900n)).toBe(`=:ETH.ETH:${ETH_DESTINATION}:4900`)
    expect(swapMemo(BTC, BTC_DESTINATION, 100n)).toBe(`=:BTC.BTC:${BTC_DESTINATION}:100`)
  })

  it('writes an Ethereum destination in its EIP-55 form', () => {
    expect(swapMemo(ETH, '0xde0b295669a9fd93d5f28d9ec85e40f4cb697bae', 1n)).toBe('=:ETH.ETH:0xde0B295669a9FD93d5F28D9Ec85E40f4cb697BAe:1')
  })

  it('fits the 80 bytes of a Bitcoin output for USDC only in the short form', () => {
    const short = swapMemo(USDC, ETH_DESTINATION, 12_345_678_901_234n)
    expect(short).toBe(`=:ETH.USDC-EB48:${ETH_DESTINATION}:12345678901234`)
    expect(new TextEncoder().encode(short).length).toBeLessThanOrEqual(MAX_OP_RETURN_BYTES)
    const whole = `=:${USDC.notation}:${ETH_DESTINATION}:12345678901234`
    expect(new TextEncoder().encode(whole).length).toBeGreaterThan(MAX_OP_RETURN_BYTES)
  })
})

describe('the comparison with the node memo', () => {
  const mine = swapMemo(ETH, ETH_DESTINATION, 4_900n)

  it('accepts the memo the browser would have written, in any of its spellings, and ignores the limit', () => {
    expect(memoMismatch(mine, ETH, ETH_DESTINATION)).toBeUndefined()
    expect(memoMismatch(`=:e:${ETH_DESTINATION.toLowerCase()}:1`, ETH, ETH_DESTINATION)).toBeUndefined()
    expect(memoMismatch(`s:ETH.ETH:${ETH_DESTINATION}`, ETH, ETH_DESTINATION)).toBeUndefined()
    expect(memoMismatch(`=:ETH.USDC-EB48:${ETH_DESTINATION}:9`, USDC, ETH_DESTINATION)).toBeUndefined()
    expect(memoMismatch(`=:ETH.USDC-${USDC.token?.contract.toUpperCase() ?? ''}:${ETH_DESTINATION}:9`, USDC, ETH_DESTINATION)).toBeUndefined()
    expect(memoMismatch(`=:BTC.BTC:${BTC_DESTINATION}:9`, BTC, BTC_DESTINATION)).toBeUndefined()
  })

  it('refuses another asset, a short form that is the tail of another contract, another destination, an affiliate, a stream and anything but a swap', () => {
    expect(memoMismatch(`=:ETH.USDT-EB48:${ETH_DESTINATION}:9`, USDC, ETH_DESTINATION)).toMatch(/another asset/)
    expect(memoMismatch(`=:ETH.USDC-FFFF:${ETH_DESTINATION}:9`, USDC, ETH_DESTINATION)).toMatch(/another asset/)
    expect(memoMismatch(`=:BTC.BTC:${ETH_DESTINATION}:9`, ETH, ETH_DESTINATION)).toMatch(/another asset/)
    expect(memoMismatch(`=:ETH.ETH:0x7777777777777777777777777777777777777777:9`, ETH, ETH_DESTINATION)).toMatch(/another destination/)
    expect(memoMismatch(`=:ETH.ETH::9`, ETH, ETH_DESTINATION)).toMatch(/another destination/)
    expect(memoMismatch(`=:ETH.ETH:${ETH_DESTINATION}:9:thor1x:1`, ETH, ETH_DESTINATION)).toMatch(/affiliate/)
    expect(memoMismatch(`=:ETH.ETH:${ETH_DESTINATION}/${BTC_DESTINATION}:9`, ETH, ETH_DESTINATION)).toMatch(/refund/)
    expect(memoMismatch(`=:ETH.ETH:${ETH_DESTINATION}/a/b:9`, ETH, ETH_DESTINATION)).toMatch(/not a plain swap/)
    expect(memoMismatch('+:ETH.ETH', ETH, ETH_DESTINATION)).toMatch(/not a plain swap/)
  })

  it('accepts the streaming form the node writes, since its limit is only compared with nothing the browser sent', () => {
    expect(memoMismatch(`=:ETH.ETH:${ETH_DESTINATION}:123/1/0`, ETH, ETH_DESTINATION)).toBeUndefined()
  })

  it('compares a Bitcoin destination exactly', () => {
    expect(memoMismatch(`=:BTC.BTC:${BTC_DESTINATION.toUpperCase()}:9`, BTC, BTC_DESTINATION)).toMatch(/another destination/)
  })
})

describe('a memo with a bar', () => {
  it('is read as no swap, since THORChain reads a memo only up to it', () => {
    expect(parseMemo('=:BTC.BTC:bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4|:100').kind).toBe('other')
  })
})
