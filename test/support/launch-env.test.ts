import { describe, expect, it } from 'vitest'
import { defaultRowsOff, emptyDesktopTables, takeNodeStandIns, withIpfsNodeStandIn, withIpfsTestValue, withSwarmNodeStandIn, withWalletTestValue } from './launch-env.mjs'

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

describe('the waits the IPFS package is lent', () => {
  it('reaches the IPFS package\'s reader under its package name, keeping what a spec handed over', () => {
    expect(JSON.parse(withIpfsTestValue('{}', '1500') ?? '')).toEqual({ 'orivon.ipfs': '{"retryWaitMs":1500}' })
    expect(JSON.parse(withIpfsTestValue(undefined, '500') ?? '')).toEqual({ 'orivon.ipfs': '{"retryWaitMs":500}' })
    expect(JSON.parse(withIpfsTestValue('{"orivon.wallet":"phrase"}', '500') ?? '')).toEqual({ 'orivon.wallet': 'phrase', 'orivon.ipfs': '{"retryWaitMs":500}' })
    expect(JSON.parse(withIpfsTestValue('{"orivon.ipfs":"own"}', '500') ?? '')).toEqual({ 'orivon.ipfs': 'own' })
  })

  it('lends how long after the node starts its answer about being reached counts, 0 included, beside the wait', () => {
    expect(JSON.parse(withIpfsTestValue('{}', undefined, '0') ?? '')).toEqual({ 'orivon.ipfs': '{"settleMs":0}' })
    expect(JSON.parse(withIpfsTestValue(undefined, '500', '250') ?? '')).toEqual({ 'orivon.ipfs': '{"retryWaitMs":500,"settleMs":250}' })
    expect(JSON.parse(withIpfsTestValue('{"orivon.ipfs":"own"}', '500', '0') ?? '')).toEqual({ 'orivon.ipfs': 'own' })
    for (const settle of ['', ' ', 'soon', '-5', '1.5', 'Infinity']) expect(withIpfsTestValue('{}', undefined, settle), settle).toBe('{}')
  })

  it('says the node is a stand-in the page starts only for a 1, beside the other values', () => {
    expect(JSON.parse(withIpfsTestValue('{}', undefined, undefined, '1') ?? '')).toEqual({ 'orivon.ipfs': '{"starts":true}' })
    expect(JSON.parse(withIpfsTestValue(undefined, '500', '0', '1') ?? '')).toEqual({ 'orivon.ipfs': '{"retryWaitMs":500,"settleMs":0,"starts":true}' })
    for (const other of ['0', 'yes', '', 'true']) expect(withIpfsTestValue('{}', undefined, undefined, other), other).toBe('{}')
  })

  it('adds nothing for no wait, or one that is not a positive whole number', () => {
    expect(withIpfsTestValue('{"a":"b"}', undefined)).toBe('{"a":"b"}')
    for (const wait of ['', ' ', 'soon', '0', '-5', '1.5', 'Infinity']) expect(withIpfsTestValue('{}', wait), wait).toBe('{}')
  })
})

describe('the servers a stand-in IPFS node answers for', () => {
  it('add the IPFS package\'s node port for a spec\'s loopback stand-in, keeping what a spec handed over', () => {
    expect(JSON.parse(withIpfsNodeStandIn(undefined, 'http://127.0.0.1:40123') ?? '')).toEqual({ 'localhost:24451': 40123 })
    expect(JSON.parse(withIpfsNodeStandIn('{"mempool.space:443":40001}', ' http://localhost:40123/ ') ?? '')).toEqual({ 'mempool.space:443': 40001, 'localhost:24451': 40123 })
    expect(JSON.parse(withIpfsNodeStandIn('{"localhost:24451":40002}', 'http://127.0.0.1:40123') ?? '')).toEqual({ 'localhost:24451': 40002 })
  })

  it('add the Swarm package\'s node port for its stand-in, beside the IPFS one', () => {
    expect(JSON.parse(withSwarmNodeStandIn(withIpfsNodeStandIn(undefined, 'http://127.0.0.1:40123'), 'http://127.0.0.1:14633') ?? '')).toEqual({ 'localhost:24451': 40123, 'localhost:14633': 14633 })
    expect(withSwarmNodeStandIn(undefined, undefined)).toBeUndefined()
    const env = { ORIVON_TEST_SWARM_NODE: 'http://127.0.0.1:14633', ORIVON_TEST_IPFS_NODE: 'http://127.0.0.1:40123' }
    expect(JSON.parse(takeNodeStandIns(env) ?? '')).toEqual({ 'localhost:24451': 40123, 'localhost:14633': 14633 })
    expect(env).toEqual({ ORIVON_TEST_IPFS_NODE: 'http://127.0.0.1:40123' })
  })

  it('add nothing with no stand-in, or one that is not a loopback http URL', () => {
    expect(withIpfsNodeStandIn(undefined, undefined)).toBeUndefined()
    expect(withIpfsNodeStandIn(undefined, ' ')).toBeUndefined()
    expect(withIpfsNodeStandIn(undefined, 'https://127.0.0.1:40123')).toBeUndefined()
    expect(withIpfsNodeStandIn(undefined, 'http://example.com:40123')).toBeUndefined()
    expect(withIpfsNodeStandIn('{"a.example:443":1}', undefined)).toBe('{"a.example:443":1}')
  })
})

describe('the packages whose rows a launch starts off', () => {
  it('are the Ethereum light client and the IPFS node with the row that reads it, so the reader and its gateways stay on', () => {
    expect(defaultRowsOff({})).toBe('orivon.helios,orivon.ipfs/network-node:ipfs-node,orivon.ipfs/data-gathering:node')
  })

  it('leave out each one a spec turns on', () => {
    expect(defaultRowsOff({ ORIVON_ETH_LIGHT_CLIENT: 'on' })).toBe('orivon.ipfs/network-node:ipfs-node,orivon.ipfs/data-gathering:node')
    expect(defaultRowsOff({ ORIVON_TEST_REAL_IPFS_NODE: 'on' })).toBe('orivon.helios')
    expect(defaultRowsOff({ ORIVON_TEST_IPFS_NODE: 'http://127.0.0.1:9999' })).toBe('orivon.helios')
    expect(defaultRowsOff({ ORIVON_TEST_IPFS_NODE: ' ' })).toBe('orivon.helios,orivon.ipfs/network-node:ipfs-node,orivon.ipfs/data-gathering:node')
    expect(defaultRowsOff({ ORIVON_ETH_LIGHT_CLIENT: 'on', ORIVON_TEST_REAL_IPFS_NODE: 'on' })).toBe('')
  })
})

describe('the desktop tables of a launch with no test seam', () => {
  it('are all four XDG base directories, set to one empty folder, on Linux', () => {
    expect(emptyDesktopTables('/tmp/none', 'linux')).toEqual({ XDG_CONFIG_HOME: '/tmp/none', XDG_DATA_HOME: '/tmp/none', XDG_CONFIG_DIRS: '/tmp/none', XDG_DATA_DIRS: '/tmp/none' })
  })

  it('are left as the system keeps them on every other system', () => {
    expect(emptyDesktopTables('/tmp/none', 'darwin')).toEqual({})
    expect(emptyDesktopTables('C:\\none', 'win32')).toEqual({})
  })
})
