import { describe, expect, it } from 'vitest'
import type { WalletUseRow } from '../../main/wallet/site-wallet.js'
import { addressTitle, changeLabel, connectedWords, groupRadios, listRadios, walletMeta } from '../site-info/wallet-model.js'

// The words and the radios of the address rows; the DOM is covered by test/integrations/e2e-wallet-connect.test.ts.

const row = (overrides: Partial<WalletUseRow> = {}): WalletUseRow => ({
  code: 'ETH_0_1',
  title: 'Ethereum address',
  display: 'shop.example',
  address: '0x9858Ef…caEda94',
  full: '0x9858EfFD232B4033E47d90003D41EC34EcaEda94',
  account: 'Main account',
  separate: false,
  main: '0x9858Ef…caEda94',
  own: null,
  listId: 'builtin:eth-metamask',
  lists: [
    { id: 'builtin:eth-metamask', label: 'Ethereum (MetaMask path)', selected: true, address: '0x9858Ef…caEda94' },
    { id: 'builtin:eth-legacy', label: 'Legacy path', selected: false, address: '0x1d6D4e…c0a1E5' }
  ],
  ...overrides
})

describe('the second line of an address row', () => {
  it('says whose Account holds the key and whether the address is the main one', () => {
    expect(walletMeta(row())).toBe('Main account · Main address')
    expect(walletMeta(row({ separate: true }))).toBe('Main account · Address of its own')
  })

  it('says how the site was connected only when the wallet remembers it', () => {
    expect(walletMeta(row({ how: 'level-4' }))).toBe('Main account · Main address · Connected automatically: Level 4 site')
    expect(walletMeta(row({ how: 'asked' }))).toBe('Main account · Main address · Connected when you allowed it')
    expect(connectedWords(undefined)).toBeUndefined()
  })

  it('names the site in the title of the page that changes an address', () => {
    expect(addressTitle(row())).toBe('Address for shop.example')
    expect(addressTitle(undefined)).toBe('Address for this site')
    expect(groupRadios(row()).map((radio) => radio.label)).toEqual(['Main', 'Separate for this site'])
  })

  it('names the code in the label of its Change link', () => {
    expect(changeLabel(row())).toBe('Change the ethereum address for this site')
  })
})

describe('the choices of the page that changes an address', () => {
  it('lights the main address for a site on it, and the address of its own for a site on that', () => {
    expect(groupRadios(row()).map((radio) => `${radio.id}:${String(radio.checked)}`)).toEqual(['main:true', 'separate:false'])
    expect(groupRadios(row({ separate: true, own: '0x1d6D4e…c0a1E5' })).map((radio) => `${radio.id}:${String(radio.checked)}`)).toEqual(['main:false', 'separate:true'])
  })

  it('shows each address, and says a new one is made when the site has none of its own yet', () => {
    const [main, own] = groupRadios(row())
    expect(main?.detail).toBe('0x9858Ef…caEda94')
    expect(own?.detail).toBe('A new address is made when you choose this')
    expect(groupRadios(row({ own: '0xabc' }))[1]?.detail).toBe('0xabc')
  })

  it('lists the lists the address can come from, the selected one lit, when more than one is on', () => {
    expect(listRadios(row()).map((radio) => `${radio.id}:${String(radio.checked)}:${radio.detail ?? ''}`)).toEqual([
      'builtin:eth-metamask:true:0x9858Ef…caEda94',
      'builtin:eth-legacy:false:0x1d6D4e…c0a1E5'
    ])
  })

  it('lists none when there is only one to pick', () => {
    expect(listRadios(row({ lists: [{ id: 'builtin:btc', label: 'Bitcoin', selected: true, address: '0xabc' }] }))).toEqual([])
    expect(listRadios(row({ lists: [] }))).toEqual([])
  })
})
