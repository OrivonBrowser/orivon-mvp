import { describe, expect, it } from 'vitest'
import { listFits } from '../../compatibility.js'
import { descriptorServes } from '../../compatibility.js'
import { MNEMONIC, kindOf } from '../../tests/fixtures.js'
import { BTC_REQUIRES } from '../btc-crypto.js'
import { BTC_ADDRESS_LISTS, BTC_CODE, BTC_DEFAULT_LIST_ID, BTC_SWAP_REFUND_LISTS, formatText, parseFormat, swapRefundPath, taprootPartnerOf } from '../btc-address-lists.js'
import { parseTemplate, pathForIndex } from '../../key-list.js'

describe('the Taproot list beside a list', () => {
  it('is the BIP-86 list of the same network for each BIP-84 list, and a Taproot list is its own', () => {
    expect(taprootPartnerOf(BTC_DEFAULT_LIST_ID)).toBe('builtin:btc-bip86')
    expect(taprootPartnerOf('builtin:btc-bip84-testnet')).toBe('builtin:btc-bip86-testnet')
    expect(taprootPartnerOf('builtin:btc-bip84-regtest')).toBe('builtin:btc-bip86-regtest')
    expect(taprootPartnerOf('builtin:btc-bip86')).toBe('builtin:btc-bip86')
    for (const list of BTC_ADDRESS_LISTS) expect(BTC_ADDRESS_LISTS.some((other) => other.id === taprootPartnerOf(list.id)), list.id).toBe(true)
  })

  it('does not exist for a list the browser did not ship, nor for the keys of a swap refund', () => {
    expect(taprootPartnerOf('installed:somebody-else')).toBeNull()
    expect(taprootPartnerOf(BTC_SWAP_REFUND_LISTS[0]?.id ?? '')).toBeNull()
  })
})

describe('the Bitcoin address lists', () => {
  it('are six derivation lists for the code, native segwit on mainnet first', () => {
    expect(BTC_ADDRESS_LISTS).toHaveLength(6)
    expect(BTC_ADDRESS_LISTS[0]).toMatchObject({ id: BTC_DEFAULT_LIST_ID, label: 'Bitcoin Native SegWit (bc1q)', pathTemplate: "m/84'/0'/0'/0/{i}", format: 'p2wpkh', kind: 'derivation', code: BTC_CODE })
    expect(BTC_ADDRESS_LISTS[1]).toMatchObject({ label: 'Bitcoin Taproot (bc1p)', pathTemplate: "m/86'/0'/0'/0/{i}", format: 'p2tr' })
    expect(new Set(BTC_ADDRESS_LISTS.map((list) => list.id)).size).toBe(6)
    expect(new Set(BTC_ADDRESS_LISTS.map((list) => list.label)).size).toBe(6)
  })

  it('use coin type 1 for testnet and regtest, and a format that tells the two apart', () => {
    const byFormat = Object.fromEntries(BTC_ADDRESS_LISTS.map((list) => [list.format, list.pathTemplate]))
    expect(byFormat['p2wpkh-testnet']).toBe("m/84'/1'/0'/0/{i}")
    expect(byFormat['p2tr-regtest']).toBe("m/86'/1'/0'/0/{i}")
    expect(Object.keys(byFormat)).toHaveLength(6)
  })

  it('all fit the keys the Crypto asks for, and read as templates that give the usual first paths', () => {
    for (const list of BTC_ADDRESS_LISTS) {
      expect(listFits(list, BTC_REQUIRES).ok, list.label).toBe(true)
      const template = parseTemplate(list.pathTemplate)
      expect(template).not.toBeNull()
      if (template !== null) expect(pathForIndex(template, 2)).toMatch(/^m\/(84|86)'\/[01]'\/0'\/0\/2$/)
    }
  })

  it('are served by the ECDSA descriptor of the built-in Account', () => {
    expect(MNEMONIC.map((descriptor) => descriptorServes(descriptor, BTC_REQUIRES, kindOf))).toEqual([null, 'scheme'])
  })

  it('has formats that read back and refuse anything else', () => {
    for (const list of BTC_ADDRESS_LISTS) {
      const parsed = parseFormat(list.format)
      expect(parsed).not.toBeNull()
      if (parsed !== null) expect(formatText(parsed)).toBe(list.format)
    }
    for (const bad of [undefined, '', 'p2pkh', 'p2wpkh-mainnet', 'p2wpkh-testnet-x', 'P2WPKH', 'p2tr-']) expect(parseFormat(bad), String(bad)).toBeNull()
  })
})

describe('the swap refund lists', () => {
  it('are chain 2 of the first BIP-84 account, on the coin type of each network', () => {
    expect(BTC_SWAP_REFUND_LISTS.map((list) => list.pathTemplate)).toEqual(["m/84'/0'/0'/2/{i}", "m/84'/1'/0'/2/{i}", "m/84'/1'/0'/2/{i}"])
    expect(swapRefundPath('mainnet', 7)).toBe("m/84'/0'/0'/2/7")
    expect(swapRefundPath('regtest', 0)).toBe("m/84'/1'/0'/2/0")
    for (const list of BTC_SWAP_REFUND_LISTS) {
      const template = parseTemplate(list.pathTemplate)
      expect(template).not.toBeNull()
      if (template !== null) expect(pathForIndex(template, 3)).toMatch(/^m\/84'\/[01]'\/0'\/2\/3$/)
    }
  })

  it('are the browser\'s own: not among the lists a person is shown, never the default, and on a chain no list or change address uses', () => {
    const shown = new Set(BTC_ADDRESS_LISTS.map((list) => list.id))
    for (const list of BTC_SWAP_REFUND_LISTS) {
      expect(shown.has(list.id), list.id).toBe(false)
      expect(list.id).not.toBe(BTC_DEFAULT_LIST_ID)
    }
    expect(new Set(BTC_SWAP_REFUND_LISTS.map((list) => list.id)).size).toBe(3)
    expect(BTC_ADDRESS_LISTS.every((list) => /\/[01]\/\{i\}$/.test(list.pathTemplate))).toBe(true)
  })

  it('refuse an index that is not a non-hardened key index', () => {
    for (const bad of [-1, 1.5, 0x80000000, Number.NaN, Number.MAX_SAFE_INTEGER + 1]) expect(() => swapRefundPath('mainnet', bad), String(bad)).toThrow(RangeError)
  })
})
