import { describe, expect, it } from 'vitest'
import { accountName } from '../address-views.js'

describe('the account as a line of a question names it', () => {
  it('is the label alone for the built-in', () => {
    expect(accountName({ label: 'Main account', providerOrigin: 'builtin' })).toBe('Main account')
  })

  it('says where an installed Account keeps it, whatever the label and whoever offered the Account', () => {
    expect(accountName({ label: 'Savings', providerOrigin: 'https://shop.example' })).toBe('Savings from shop.example')
    expect(accountName({ label: 'Account', providerOrigin: 'https://shop.example' })).toBe('Account from shop.example')
    expect(accountName({ label: 'Account', providerOrigin: 'https://wallet.orivon.eth' })).toBe('Account from wallet.orivon.eth')
  })
})
