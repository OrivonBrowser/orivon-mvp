import { describe, expect, it } from 'vitest'
import { connectDecision, isWalletConnectCode, onlyWalletRows } from '../connect-policy.js'
import type { ConnectDecision, ConnectFacts } from '../connect-policy.js'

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
