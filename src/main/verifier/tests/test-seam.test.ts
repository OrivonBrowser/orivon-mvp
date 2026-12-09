import { describe, expect, it } from 'vitest'
import { parseBackgroundPinDelayMs, parseEthTestSeam, parseUpdateWatchMs } from '../test-seam.js'

describe('parseUpdateWatchMs', () => {
  it('reads the interval a suite asked for', () => {
    expect(parseUpdateWatchMs({ ORIVON_TEST_UPDATE_WATCH_MS: '5000' })).toBe(5000)
  })

  it('is undefined when unset, malformed or too short to be a real interval', () => {
    expect(parseUpdateWatchMs({})).toBeUndefined()
    expect(parseUpdateWatchMs({ ORIVON_TEST_UPDATE_WATCH_MS: 'soon' })).toBeUndefined()
    expect(parseUpdateWatchMs({ ORIVON_TEST_UPDATE_WATCH_MS: '10' })).toBeUndefined()
  })
})

describe('parseBackgroundPinDelayMs', () => {
  it('reads how long a suite asked the background download to wait, zero included', () => {
    expect(parseBackgroundPinDelayMs({ ORIVON_TEST_BACKGROUND_PIN_DELAY_MS: '20000' })).toBe(20_000)
    expect(parseBackgroundPinDelayMs({ ORIVON_TEST_BACKGROUND_PIN_DELAY_MS: '0' })).toBe(0)
  })

  it('is undefined when unset or malformed, so the ordinary delay applies', () => {
    expect(parseBackgroundPinDelayMs({})).toBeUndefined()
    expect(parseBackgroundPinDelayMs({ ORIVON_TEST_BACKGROUND_PIN_DELAY_MS: 'later' })).toBeUndefined()
    expect(parseBackgroundPinDelayMs({ ORIVON_TEST_BACKGROUND_PIN_DELAY_MS: '-5' })).toBeUndefined()
  })
})

describe('parseEthTestSeam -- a fixture IPFS node', () => {
  const fixtures = { ORIVON_TEST_ETH_FIXTURES: '{}' }

  it('reads the endpoint a suite serves as the IPFS node, and leaves the wait before a block is asked for again to the IPFS reader', () => {
    const seam = parseEthTestSeam({ ...fixtures, ORIVON_TEST_IPFS_NODE: 'http://127.0.0.1:9999', ORIVON_TEST_IPFS_NODE_RETRY_WAIT_MS: '1500' })
    expect(seam?.ipfsNode).toEqual({ endpoint: 'http://127.0.0.1:9999' })
  })

  it('has no node unless a suite names one', () => {
    expect(parseEthTestSeam(fixtures)?.ipfsNode).toBeUndefined()
    expect(parseEthTestSeam({ ...fixtures, ORIVON_TEST_IPFS_NODE: 'http://127.0.0.1:9999' })?.ipfsNode).toEqual({ endpoint: 'http://127.0.0.1:9999' })
  })

  it('reads what the router did with a port an integration asks it for and how long the node runs before its reach counts, and ignores anything else', () => {
    const node = { ...fixtures, ORIVON_TEST_IPFS_NODE: 'http://127.0.0.1:9999' }
    expect(parseEthTestSeam({ ...node, ORIVON_TEST_ROUTER_MAPPING: 'mapped', ORIVON_TEST_IPFS_SETTLE_MS: '0' })).toMatchObject({ routerMapping: 'mapped', ipfsNode: { endpoint: 'http://127.0.0.1:9999', settleMs: 0 } })
    expect(parseEthTestSeam({ ...node, ORIVON_TEST_ROUTER_MAPPING: 'not-public', ORIVON_TEST_IPFS_SETTLE_MS: '250' })).toMatchObject({ routerMapping: 'not-public', ipfsNode: { endpoint: 'http://127.0.0.1:9999', settleMs: 250 } })
    expect(parseEthTestSeam({ ...node, ORIVON_TEST_ROUTER_MAPPING: 'searching', ORIVON_TEST_IPFS_SETTLE_MS: 'soon' })?.routerMapping).toBeUndefined()
    expect(parseEthTestSeam({ ...node, ORIVON_TEST_ROUTER_MAPPING: 'searching', ORIVON_TEST_IPFS_SETTLE_MS: 'soon' })?.ipfsNode).toEqual({ endpoint: 'http://127.0.0.1:9999' })
    expect(parseEthTestSeam({ ...node, ORIVON_TEST_IPFS_SETTLE_MS: '-5' })?.ipfsNode).toEqual({ endpoint: 'http://127.0.0.1:9999' })
  })

  it('has the node read its start options only when a suite asks for it with a 1', () => {
    const node = { ...fixtures, ORIVON_TEST_IPFS_NODE: 'http://127.0.0.1:9999' }
    expect(parseEthTestSeam({ ...node, ORIVON_TEST_IPFS_STARTS: '1' })?.ipfsNode).toEqual({ endpoint: 'http://127.0.0.1:9999', starts: true })
    for (const other of ['0', 'yes', '']) expect(parseEthTestSeam({ ...node, ORIVON_TEST_IPFS_STARTS: other })?.ipfsNode).toEqual({ endpoint: 'http://127.0.0.1:9999' })
  })
})

describe('parseEthTestSeam -- fixture records', () => {
  it('reads a name given as a string, or as an object of its records', () => {
    const fixtures = { 'a.eth': 'ipfs://x', 'b.eth': { contenthash: 'ipfs://y', 'content.https': 'https://example.com/' } }
    expect(parseEthTestSeam({ ORIVON_TEST_ETH_FIXTURES: JSON.stringify(fixtures) })?.fixtures).toEqual(fixtures)
  })

  it('throws on an entry that is neither a string nor an object of strings', () => {
    for (const bad of [{ 'a.eth': 5 }, { 'a.eth': { 'content.ipfs': 5 } }, { 'a.eth': ['ipfs://x'] }, { 'a.eth': null }, []]) {
      expect(() => parseEthTestSeam({ ORIVON_TEST_ETH_FIXTURES: JSON.stringify(bad) })).toThrow('ORIVON_TEST_ETH_FIXTURES')
    }
  })

  it('lets records name a server on this computer only when asked', () => {
    const base = { ORIVON_TEST_ETH_FIXTURES: '{}' }
    expect(parseEthTestSeam(base)?.recordUrlsOnLoopback).toBeUndefined()
    expect(parseEthTestSeam({ ...base, ORIVON_TEST_RECORD_URLS_ON_LOOPBACK: '1' })?.recordUrlsOnLoopback).toBe(true)
    expect(parseEthTestSeam({ ...base, ORIVON_TEST_RECORD_URLS_ON_LOOPBACK: '0' })?.recordUrlsOnLoopback).toBeUndefined()
  })
})

describe('parseEthTestSeam -- the fixture for the Swarm node\'s storage', () => {
  const fixtures = { ORIVON_TEST_ETH_FIXTURES: '{}' }
  const address = `0x${'ab'.repeat(20)}`
  const named = (over: Record<string, unknown>): Record<string, string> => ({ ...fixtures, ORIVON_TEST_SWARM_STORAGE: JSON.stringify({ node: 'http://127.0.0.1:20001/', address, ...over }) })

  it('reads the node and the wallet a suite named, without a trailing slash', () => {
    expect(parseEthTestSeam(named({}))?.swarmStorage).toEqual({ node: 'http://127.0.0.1:20001', address })
  })

  it('has none unless a suite names one', () => {
    expect(parseEthTestSeam(fixtures)?.swarmStorage).toBeUndefined()
    expect(parseEthTestSeam({ ...fixtures, ORIVON_TEST_SWARM_STORAGE: ' ' })?.swarmStorage).toBeUndefined()
  })

  it('throws on a fixture that is not on this computer or has no wallet address of the node', () => {
    for (const over of [{ node: 'http://example.com:80' }, { node: 'https://127.0.0.1:20001' }, { address: '0xABC' }, { address: `0x${'AB'.repeat(20)}` }, { node: 7 }]) {
      expect(() => parseEthTestSeam(named(over)), JSON.stringify(over)).toThrow(/ORIVON_TEST_SWARM_STORAGE/)
    }
    expect(() => parseEthTestSeam({ ...fixtures, ORIVON_TEST_SWARM_STORAGE: '[]' })).toThrow(/ORIVON_TEST_SWARM_STORAGE/)
  })
})

