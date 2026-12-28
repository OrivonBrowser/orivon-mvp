import { describe, expect, it } from 'vitest'
import { connectDecision, isWalletConnectCode, onlyWalletRows, readOnlyNetworksOf, WALLET_CONNECT_CODES } from '../connect-policy.js'
import type { ConnectDecision, ConnectFacts } from '../connect-policy.js'
import { BTC_CRYPTO_DECLARATION, ETH_CRYPTO_DECLARATION, NOSTR_CRYPTO_DECLARATION } from '../../../packages/wallet/integration/declaration.js'

describe('connectDecision', () => {
  const table: Array<[string, ConnectFacts, ConnectDecision]> = [
    ['an unlocked site with the rule on and nothing remembered', { unlock: true, autoConnectOn: true }, 'silent'],
    ['an unlocked site with a record that holds no switch-off', { unlock: true, autoConnectOn: true, existing: { switchedOff: false } }, 'silent'],
    ['a site the mix does not unlock (below Level 4, warned, pending or unreachable)', { unlock: false, autoConnectOn: true }, 'prompt'],
    ['an unlocked site while the person has the rule off', { unlock: true, autoConnectOn: false }, 'prompt'],
    ['an unlocked site the person switched off', { unlock: true, autoConnectOn: true, existing: { switchedOff: true } }, 'prompt'],
    ['an unlocked site while what the person switched off could not be read', { unlock: true, autoConnectOn: true, existing: { switchedOff: false, unknown: true } }, 'prompt'],
    ['nothing allows it', { unlock: false, autoConnectOn: false, existing: { switchedOff: true } }, 'prompt'],
    ['a site that is not unlocked and has a clean record', { unlock: false, autoConnectOn: true, existing: { switchedOff: false } }, 'prompt']
  ]
  it.each(table)('%s', (_name, facts, expected) => {
    expect(connectDecision(facts)).toBe(expected)
  })
})

describe('onlyWalletRows', () => {
  it('holds for rows of the three wallet codes', () => {
    expect(onlyWalletRows([{ code: 'ETH_0_1', group: 'addresses' }, { code: 'BTC_0_1', group: 'sign' }, { code: 'NOSTR_0_1', group: 'sign' }])).toBe(true)
  })

  it('holds when a read-only network row rides with the wallet rows, and only its read group', () => {
    const wallet = { code: 'ETH_0_1', group: 'addresses' }
    expect(onlyWalletRows([wallet, { code: 'ETH_NET_0_1_READONLY', group: 'read' }])).toBe(true)
    expect(onlyWalletRows([wallet, { code: 'BTC_NET_0_1_READONLY', group: 'read' }])).toBe(true)
    expect(onlyWalletRows([wallet, { code: 'ETH_NET_0_1_READONLY', group: 'other' }])).toBe(false)
    expect(onlyWalletRows([{ code: 'ETH_NET_0_1_READONLY', group: 'read' }, { code: 'ETH_NET_0_1', group: 'broadcast' }])).toBe(false)
  })

  it('fails for read-only network rows with no wallet row beside them', () => {
    expect(onlyWalletRows([{ code: 'ETH_NET_0_1_READONLY', group: 'read' }])).toBe(false)
    expect(onlyWalletRows([{ code: 'ETH_NET_0_1_READONLY', group: 'read' }, { code: 'BTC_NET_0_1_READONLY', group: 'read' }])).toBe(false)
  })

  it('fails for an empty question', () => {
    expect(onlyWalletRows([])).toBe(false)
  })

  it('fails when one row is a network, a store of files or a code nothing describes', () => {
    const wallet = { code: 'ETH_0_1', group: 'addresses' }
    expect(onlyWalletRows([wallet, { code: 'ETH_NET_0_1', group: 'broadcast' }])).toBe(false)
    expect(onlyWalletRows([wallet, { code: 'IPFS_0_1', group: 'store' }])).toBe(false)
    expect(onlyWalletRows([wallet, { code: 'MYSTERY_0_1', group: undefined }])).toBe(false)
    expect(onlyWalletRows([{ code: 'ETH_0_1', group: undefined }])).toBe(false)
  })

  it('names exactly the wallet codes and no look-alike', () => {
    expect(['ETH_0_1', 'BTC_0_1', 'NOSTR_0_1'].every(isWalletConnectCode)).toBe(true)
    expect(['ETH_NET_0_1', 'ETH_NET_0_1_READONLY', 'BTC_NET_0_1', 'ETH_PRICE_0_1', 'ETH_0_2', 'eth_0_1', 'ETH_0_1 '].some(isWalletConnectCode)).toBe(false)
  })
})

describe('the codes a connect takes without a question, from what Orivon holds and what the active Cryptos use', () => {
  it('are the coins with a coin file', () => {
    expect([...WALLET_CONNECT_CODES]).toEqual(['ETH_0_1', 'BTC_0_1', 'NOSTR_0_1'])
  })

  it('count the read-only network codes the own Cryptos of the wallet use, and only those', () => {
    const uses = [ETH_CRYPTO_DECLARATION, BTC_CRYPTO_DECLARATION, NOSTR_CRYPTO_DECLARATION].flatMap((declaration) => declaration.uses ?? [])
    expect([...readOnlyNetworksOf(uses)]).toEqual([['ETH_NET_0_1_READONLY', 'read'], ['BTC_NET_0_1_READONLY', 'read']])
  })

  it('leave out a network code that can do more than read and a read-only form of any other code', () => {
    expect([...readOnlyNetworksOf([{ code: 'ETH_NET_0_1' }, { code: 'IPFS_0_1_READONLY' }, { code: 'not a code' }])]).toEqual([])
  })

  it('put the question for a row of a network no active Crypto uses, and not for one it does', () => {
    const rows = [{ code: 'ETH_0_1', group: 'addresses' }, { code: 'GNOSIS_NET_0_1_READONLY', group: 'read' }]
    expect(onlyWalletRows(rows, readOnlyNetworksOf([{ code: 'ETH_NET_0_1_READONLY' }]))).toBe(false)
    expect(onlyWalletRows(rows, readOnlyNetworksOf([{ code: 'GNOSIS_NET_0_1_READONLY' }]))).toBe(true)
    expect(onlyWalletRows(rows)).toBe(false)
  })
})
