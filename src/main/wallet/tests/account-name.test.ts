import { describe, expect, it } from 'vitest'
import { accountName } from '../address-views.js'

describe('the account as a line of a question names it', () => {
  it('is the label alone for the built-in and for an Account of a package the build carries', () => {
    expect(accountName({ label: 'Main account', providerOrigin: 'builtin' })).toBe('Main account')
    expect(accountName({ label: 'Main account', providerOrigin: 'https://wallet.carried.example', carried: true })).toBe('Main account')
  })

  it('says where an installed Account keeps it, whatever the label', () => {
    expect(accountName({ label: 'Savings', providerOrigin: 'https://shop.example' })).toBe('Savings from shop.example')
    expect(accountName({ label: 'Account', providerOrigin: 'https://shop.example' })).toBe('Account from shop.example')
  })
})
