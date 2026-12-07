import { describe, expect, it } from 'vitest'
import { defaultRowsOff, withWalletTestValue } from './launch-env.mjs'

describe('the test values a launch hands to the integration hosts', () => {
  it('carry the wallet phrase under the package name, keeping what a spec handed over', () => {
    expect(JSON.parse(withWalletTestValue(undefined, 'test test'))).toEqual({ 'orivon.wallet': 'test test' })
    expect(JSON.parse(withWalletTestValue('{"orivon.other":"x"}', 'test test'))).toEqual({ 'orivon.other': 'x', 'orivon.wallet': 'test test' })
    expect(JSON.parse(withWalletTestValue('{"orivon.wallet":"own"}', 'test test'))).toEqual({ 'orivon.wallet': 'own' })
  })

  it('carry no phrase for an empty mnemonic, and drop a value that is not a JSON object', () => {
    expect(JSON.parse(withWalletTestValue(undefined, ''))).toEqual({})
    expect(JSON.parse(withWalletTestValue('not json', '  '))).toEqual({})
    expect(JSON.parse(withWalletTestValue('[1]', 'test'))).toEqual({ 'orivon.wallet': 'test' })
  })
})

describe('the packages whose rows a launch starts off', () => {
  it('are the Ethereum light client and the IPFS node with the row that reads it, so the reader and its gateways stay on', () => {
    expect(defaultRowsOff({})).toBe('orivon.helios,orivon.ipfs/network-node,orivon.ipfs/data-gathering:node')
  })

  it('leave out each one a spec turns on', () => {
    expect(defaultRowsOff({ ORIVON_ETH_LIGHT_CLIENT: 'on' })).toBe('orivon.ipfs/network-node,orivon.ipfs/data-gathering:node')
    expect(defaultRowsOff({ ORIVON_TEST_REAL_IPFS_NODE: 'on' })).toBe('orivon.helios')
    expect(defaultRowsOff({ ORIVON_TEST_IPFS_NODE: 'http://127.0.0.1:9999' })).toBe('orivon.helios')
    expect(defaultRowsOff({ ORIVON_TEST_IPFS_NODE: ' ' })).toBe('orivon.helios,orivon.ipfs/network-node,orivon.ipfs/data-gathering:node')
    expect(defaultRowsOff({ ORIVON_ETH_LIGHT_CLIENT: 'on', ORIVON_TEST_REAL_IPFS_NODE: 'on' })).toBeUndefined()
  })
})
