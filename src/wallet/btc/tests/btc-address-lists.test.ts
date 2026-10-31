import { describe, expect, it } from 'vitest'
import { listFits } from '../../compatibility.js'
import { descriptorServes } from '../../compatibility.js'
import { MNEMONIC, kindOf } from '../../tests/fixtures.js'
import { BTC_REQUIRES } from '../btc-crypto.js'
import { BTC_ADDRESS_LISTS, BTC_CODE, BTC_DEFAULT_LIST_ID, formatText, parseFormat } from '../btc-address-lists.js'
import { parseTemplate, pathForIndex } from '../../key-list.js'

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
