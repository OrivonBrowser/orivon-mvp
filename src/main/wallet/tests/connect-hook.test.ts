import { afterEach, describe, expect, it } from 'vitest'
import { publishWallet, walletConnect } from '../connect-hook.js'
import type { WalletConnect } from '../wallet-connect.js'
import type { WalletSite } from '../site-wallet.js'

const SITE = 'https://shop.example'
const site = {} as WalletSite
const connect = (unknown: boolean): WalletConnect => ({ offer: async () => undefined, marksUnknown: () => unknown })

afterEach(() => { publishWallet(undefined) })

describe('the wallet the consent question finds when it is used', () => {
  it('does not know what the person switched off while no wallet is published, so nothing is remembered on a guess', () => {
    expect(walletConnect.marksUnknown(SITE)).toBe(true)
  })

  it('asks the wallet that is published, and again the moment it is gone', () => {
    publishWallet({ connect: connect(false), site })
    expect(walletConnect.marksUnknown(SITE)).toBe(false)
    publishWallet({ connect: connect(true), site })
    expect(walletConnect.marksUnknown(SITE)).toBe(true)
    publishWallet(undefined)
    expect(walletConnect.marksUnknown(SITE)).toBe(true)
  })
})
