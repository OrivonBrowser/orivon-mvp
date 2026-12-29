import { describe, expect, it } from 'vitest'
import type { DerivationListInfo } from '../../../../wallet/address-list.js'
import { parseTemplate, pathForIndex } from '../../../../wallet/key-list.js'
import { BTC_CODE, BTC_SWAP_REFUND_LISTS, formatText, parseFormat, swapRefundPath, taprootPartnerOf } from '../btc-format.js'

const list = (id: string, pathTemplate: string, format?: string): DerivationListInfo => ({ id, code: BTC_CODE, label: id, kind: 'derivation', pathTemplate, ...(format === undefined ? {} : { format }) })
const LISTS = [
  list('segwit', "m/84'/0'/0'/0/{i}", 'p2wpkh'),
  list('taproot', "m/86'/0'/0'/0/{i}", 'p2tr'),
  list('segwit-testnet', "m/84'/1'/0'/0/{i}", 'p2wpkh-testnet'),
  list('taproot-testnet', "m/86'/1'/0'/0/{i}", 'p2tr-testnet'),
  list('segwit-regtest', "m/84'/1'/0'/0/{i}", 'p2wpkh-regtest')
]

describe('the Taproot list beside a list', () => {
  it('is the BIP-86 list of the same network and account for each BIP-84 list, and a Taproot list is its own', () => {
    expect(taprootPartnerOf(LISTS, 'segwit')).toBe('taproot')
    expect(taprootPartnerOf(LISTS, 'segwit-testnet')).toBe('taproot-testnet')
    expect(taprootPartnerOf(LISTS, 'taproot')).toBe('taproot')
    expect(taprootPartnerOf(LISTS, 'taproot-testnet')).toBe('taproot-testnet')
  })

  it('does not exist when no list is there to be the partner, for a list with no Bitcoin format or another path, nor for a list that is not offered', () => {
    expect(taprootPartnerOf(LISTS, 'segwit-regtest')).toBeNull()
    expect(taprootPartnerOf(LISTS.filter((each) => each.id !== 'taproot'), 'segwit')).toBeNull()
    expect(taprootPartnerOf([list('legacy', "m/44'/0'/0'/0/{i}", 'p2wpkh'), ...LISTS], 'legacy')).toBeNull()
    expect(taprootPartnerOf([list('plain', "m/84'/0'/0'/0/{i}"), ...LISTS], 'plain')).toBeNull()
    expect(taprootPartnerOf(LISTS, 'installed:somebody-else')).toBeNull()
    expect(taprootPartnerOf([{ id: 'shown', code: BTC_CODE, label: 'shown', kind: 'fixed' }, ...LISTS], 'shown')).toBeNull()
  })

  it('does not exist for the keys of a swap refund', () => {
    expect(taprootPartnerOf([...BTC_SWAP_REFUND_LISTS, ...LISTS], BTC_SWAP_REFUND_LISTS[0]?.id ?? '')).toBeNull()
  })
})

describe('the format of a Bitcoin key', () => {
  it('reads back as written and refuses anything else', () => {
    for (const text of ['p2wpkh', 'p2tr', 'p2wpkh-testnet', 'p2tr-testnet', 'p2wpkh-regtest', 'p2tr-regtest']) {
      const parsed = parseFormat(text)
      expect(parsed, text).not.toBeNull()
      if (parsed !== null) expect(formatText(parsed)).toBe(text)
    }
    for (const bad of [undefined, '', 'p2pkh', 'p2wpkh-mainnet', 'p2wpkh-testnet-x', 'P2WPKH', 'p2tr-']) expect(parseFormat(bad), String(bad)).toBeNull()
  })
})

describe('the swap refund lists', () => {
  it('are chain 2 of the first BIP-84 account, on the coin type of each network', () => {
    expect(BTC_SWAP_REFUND_LISTS.map((each) => each.pathTemplate)).toEqual(["m/84'/0'/0'/2/{i}", "m/84'/1'/0'/2/{i}", "m/84'/1'/0'/2/{i}"])
    expect(swapRefundPath('mainnet', 7)).toBe("m/84'/0'/0'/2/7")
    expect(swapRefundPath('regtest', 0)).toBe("m/84'/1'/0'/2/0")
    for (const each of BTC_SWAP_REFUND_LISTS) {
      const template = parseTemplate(each.pathTemplate)
      expect(template).not.toBeNull()
      if (template !== null) expect(pathForIndex(template, 3)).toMatch(/^m\/84'\/[01]'\/0'\/2\/3$/)
    }
  })

  it('are three, each its own, and none is an address list anyone offers', () => {
    expect(new Set(BTC_SWAP_REFUND_LISTS.map((each) => each.id)).size).toBe(3)
    expect(BTC_SWAP_REFUND_LISTS.every((each) => each.id.startsWith('builtin:btc-swap-refund'))).toBe(true)
  })

  it('refuse an index that is not a non-hardened key index', () => {
    for (const bad of [-1, 1.5, 0x80000000, Number.NaN, Number.MAX_SAFE_INTEGER + 1]) expect(() => swapRefundPath('mainnet', bad), String(bad)).toThrow(RangeError)
  })
})
