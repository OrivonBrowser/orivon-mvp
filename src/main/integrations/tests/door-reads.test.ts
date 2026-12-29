// A door names the reads the browser makes for a page nobody connected: only what a chain's nodes say of the chain, with nothing sent and nothing of the person in it.
import { describe, expect, it } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { ETH_CRYPTO_DECLARATION } from '../../../packages/wallet/integration/declaration.js'
import { createLiveRegistry } from '../../standards/live-registry.js'
import { doorReadRefusals, isRead } from '../door-reads.js'

const { view } = createLiveRegistry()
const naming = (code: string, fn: string): Integration => ({ type: 'crypto', id: 'coin', name: 'Coin', codes: ['NOSTR_0_1'], page: [{ name: 'nostr', quiet: { answers: { x: { value: 1 }, y: { read: { code, fn, as: 'number' } } } } }] }) as unknown as Integration
const codes = (declaration: Integration): string[] => doorReadRefusals(declaration, view).map((refusal) => refusal.code)

describe('a read a door names', () => {
  it('is one of a chain\'s nodes that takes nothing and answers a whole number', () => {
    for (const code of ['ETH_NET_0_1_READONLY', 'ETH_NET_0_1']) expect(codes(naming(code, 'chainId'))).toEqual([])
    expect(codes(ETH_CRYPTO_DECLARATION)).toEqual([])
  })

  it.each([
    ['the address of a site', 'ETH_0_1', 'getAddresses'],
    ['a number of the wallet', 'ETH_0_1', 'chainId'],
    ['a function that sends', 'ETH_NET_0_1', 'sendRawTransaction'],
    ['a read that takes an address', 'ETH_NET_0_1_READONLY', 'getBalance'],
    ['a read that answers more than a number', 'ETH_NET_0_1_READONLY', 'feeHistory'],
    ['a function there is none of', 'ETH_NET_0_1_READONLY', 'constructor'],
    ['a code there is none of', 'XYZ_0_1', 'chainId'],
    ['a price', 'ETH_PRICE_0_1', 'price']
  ])('is refused at install when it is %s', (_what, code, fn) => {
    expect(codes(naming(code, fn))).toEqual(['door-read'])
  })
})

describe('what a look at the events of a page may call', () => {
  it('is a read of addresses or of a network, and nothing an Account does, writes or takes back', () => {
    for (const [code, fn] of [['ETH_0_1', 'getAddresses'], ['NOSTR_0_1', 'getPublicKey'], ['ETH_NET_0_1_READONLY', 'getBalance']] as const) expect(isRead(code, fn, view), fn).toBe(true)
    for (const [code, fn] of [['ETH_0_1', 'signMessage'], ['ETH_0_1', 'sendSeries'], ['ETH_0_1', 'seriesCancel'], ['NOSTR_0_1', 'nip44Decrypt'], ['ETH_NET_0_1', 'sendRawTransaction'], ['ETH_NET_0_1_READONLY', 'sendRawTransaction'], ['BTC_0_1', 'signLeafSpend']] as const) expect(isRead(code, fn, view), fn).toBe(false)
  })
})
