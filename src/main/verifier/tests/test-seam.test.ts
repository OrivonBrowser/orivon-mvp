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

describe('parseEthTestSeam -- what the router does with a port', () => {
  const fixtures = { ORIVON_TEST_ETH_FIXTURES: '{}' }

  it('reads what the router did with a port an integration asks it for, and ignores anything else', () => {
    expect(parseEthTestSeam({ ...fixtures, ORIVON_TEST_ROUTER_MAPPING: 'mapped' })).toMatchObject({ routerMapping: 'mapped' })
    expect(parseEthTestSeam({ ...fixtures, ORIVON_TEST_ROUTER_MAPPING: 'not-public' })).toMatchObject({ routerMapping: 'not-public' })
    expect(parseEthTestSeam({ ...fixtures, ORIVON_TEST_ROUTER_MAPPING: 'searching' })?.routerMapping).toBeUndefined()
  })

  it('names no node: a stand-in for a local node is its package\'s to read', () => {
    expect(parseEthTestSeam({ ...fixtures, ORIVON_TEST_IPFS_NODE: 'http://127.0.0.1:9999' })).toEqual({ fixtures: {}, dnsOverHttps: undefined })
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
