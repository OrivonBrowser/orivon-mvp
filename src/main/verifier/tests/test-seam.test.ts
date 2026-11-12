import { describe, expect, it } from 'vitest'
import type { EthRpcReply } from '../../../protocols/verifier-host/protocol.js'
import { asksBeaconServers, fixtureProvenReply, parseBackgroundPinDelayMs, parseEthTestSeam, parseProvenBlock, parseUpdateWatchMs, provenAt } from '../test-seam.js'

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

  it('reads the endpoint a suite serves as the IPFS node, and how long a block it could not give waits to be asked again', () => {
    const seam = parseEthTestSeam({ ...fixtures, ORIVON_TEST_IPFS_NODE: 'http://127.0.0.1:9999', ORIVON_TEST_IPFS_NODE_RETRY_WAIT_MS: '1500' })
    expect(seam?.ipfsNode).toEqual({ endpoint: 'http://127.0.0.1:9999', retryWaitMs: 1500 })
  })

  it('has no node unless a suite names one, and the ordinary wait unless it names a valid one', () => {
    expect(parseEthTestSeam(fixtures)?.ipfsNode).toBeUndefined()
    expect(parseEthTestSeam({ ...fixtures, ORIVON_TEST_IPFS_NODE: 'http://127.0.0.1:9999' })?.ipfsNode).toEqual({ endpoint: 'http://127.0.0.1:9999' })
    expect(parseEthTestSeam({ ...fixtures, ORIVON_TEST_IPFS_NODE: 'http://127.0.0.1:9999', ORIVON_TEST_IPFS_NODE_RETRY_WAIT_MS: 'soon' })?.ipfsNode).toEqual({ endpoint: 'http://127.0.0.1:9999' })
  })

  it('reads what the router did with the node\'s port and how long the node runs before its reach counts, and ignores anything else', () => {
    const node = { ...fixtures, ORIVON_TEST_IPFS_NODE: 'http://127.0.0.1:9999' }
    expect(parseEthTestSeam({ ...node, ORIVON_TEST_IPFS_MAPPING: 'mapped', ORIVON_TEST_IPFS_SETTLE_MS: '0' })?.ipfsNode).toEqual({ endpoint: 'http://127.0.0.1:9999', mapping: 'mapped', settleMs: 0 })
    expect(parseEthTestSeam({ ...node, ORIVON_TEST_IPFS_MAPPING: 'not-public', ORIVON_TEST_IPFS_SETTLE_MS: '250' })?.ipfsNode).toEqual({ endpoint: 'http://127.0.0.1:9999', mapping: 'not-public', settleMs: 250 })
    expect(parseEthTestSeam({ ...node, ORIVON_TEST_IPFS_MAPPING: 'searching', ORIVON_TEST_IPFS_SETTLE_MS: 'soon' })?.ipfsNode).toEqual({ endpoint: 'http://127.0.0.1:9999' })
    expect(parseEthTestSeam({ ...node, ORIVON_TEST_IPFS_SETTLE_MS: '-5' })?.ipfsNode).toEqual({ endpoint: 'http://127.0.0.1:9999' })
  })

  it('has the node read its start options only when a suite asks for it with a 1', () => {
    const node = { ...fixtures, ORIVON_TEST_IPFS_NODE: 'http://127.0.0.1:9999' }
    expect(parseEthTestSeam({ ...node, ORIVON_TEST_IPFS_STARTS: '1' })?.ipfsNode).toEqual({ endpoint: 'http://127.0.0.1:9999', starts: true })
    for (const other of ['0', 'yes', '']) expect(parseEthTestSeam({ ...node, ORIVON_TEST_IPFS_STARTS: other })?.ipfsNode).toEqual({ endpoint: 'http://127.0.0.1:9999' })
  })
})

describe('parseEthTestSeam -- a fixture Ethereum endpoint', () => {
  const fixtures = { ORIVON_TEST_ETH_FIXTURES: '{}' }

  it('reads a loopback endpoint a suite serves as the Ethereum node', () => {
    expect(parseEthTestSeam({ ...fixtures, ORIVON_TEST_ETH_RPC: 'http://127.0.0.1:8545' })?.ethRpc).toBe('http://127.0.0.1:8545')
  })

  it('has none unless a suite names one', () => {
    expect(parseEthTestSeam(fixtures)?.ethRpc).toBeUndefined()
    expect(parseEthTestSeam({ ...fixtures, ORIVON_TEST_ETH_RPC: ' ' })?.ethRpc).toBeUndefined()
  })

  it.each(['https://127.0.0.1:8545', 'http://example.com:8545', 'http://127.0.0.1', 'http://127.0.0.1:8545/path', 'not a url'])('refuses %s: a test node is on loopback', (endpoint) => {
    expect(() => parseEthTestSeam({ ...fixtures, ORIVON_TEST_ETH_RPC: endpoint })).toThrow(/loopback/)
  })
})

describe('parseEthTestSeam -- a fixture Ethereum endpoint for each network', () => {
  const fixtures = { ORIVON_TEST_ETH_FIXTURES: '{}' }
  const parse = (value: string): ReturnType<typeof parseEthTestSeam> => parseEthTestSeam({ ...fixtures, ORIVON_TEST_ETH_RPC: value })

  it('reads a network=url entry as that test network\'s node, and a bare address as mainnet\'s as ever', () => {
    expect(parse('sepolia=http://127.0.0.1:8546')?.testnetRpcs).toEqual({ sepolia: 'http://127.0.0.1:8546' })
    expect(parse('sepolia=http://127.0.0.1:8546')?.ethRpc).toBeUndefined()
    expect(parse('http://127.0.0.1:8545,hoodi=http://localhost:8547')).toMatchObject({ ethRpc: 'http://127.0.0.1:8545', testnetRpcs: { hoodi: 'http://localhost:8547' } })
    expect(parse('mainnet=http://127.0.0.1:8545, sepolia=http://127.0.0.1:8546 ,hoodi=http://[::1]:8547')).toMatchObject({ ethRpc: 'http://127.0.0.1:8545', testnetRpcs: { sepolia: 'http://127.0.0.1:8546', hoodi: 'http://[::1]:8547' } })
  })

  it('has no test network node unless a suite names one', () => {
    expect(parse('http://127.0.0.1:8545')?.testnetRpcs).toBeUndefined()
    expect(parseEthTestSeam(fixtures)?.testnetRpcs).toBeUndefined()
  })

  it.each(['sepolia=https://127.0.0.1:8546', 'sepolia=http://example.com:8546', 'hoodi=http://127.0.0.1', 'sepolia=', 'sepolia'])('refuses %s: a test node is on loopback', (entry) => {
    expect(() => parse(entry)).toThrow(/loopback/)
  })

  it('refuses a network it does not read, and a network named twice', () => {
    expect(() => parse('goerli=http://127.0.0.1:8546')).toThrow(/goerli/)
    expect(() => parse('sepolia=http://127.0.0.1:8546,sepolia=http://127.0.0.1:8547')).toThrow(/twice/)
    expect(() => parse('http://127.0.0.1:8545,mainnet=http://127.0.0.1:8546')).toThrow(/twice/)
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

describe('asksBeaconServers -- whether a test network\'s checkpoint is fetched', () => {
  const fixtures = { ORIVON_TEST_ETH_FIXTURES: '{}' }

  it('is so in an ordinary build, which has no seam', () => {
    expect(asksBeaconServers(undefined)).toBe(true)
  })

  it('is not so in a test build unless a suite opts in', () => {
    expect(asksBeaconServers(parseEthTestSeam(fixtures))).toBe(false)
    expect(asksBeaconServers(parseEthTestSeam({ ...fixtures, ORIVON_TEST_LIVE_TESTNET_CHECKPOINTS: '0' }))).toBe(false)
    expect(asksBeaconServers(parseEthTestSeam({ ...fixtures, ORIVON_TEST_LIVE_TESTNET_CHECKPOINTS: '1' }))).toBe(true)
  })
})

describe('parseEthTestSeam -- the clock of Gnosis Chain\'s light client', () => {
  const fixtures = { ORIVON_TEST_ETH_FIXTURES: '{}' }

  it('reads the instant a suite replaying recorded answers asked for', () => {
    expect(parseEthTestSeam({ ...fixtures, ORIVON_TEST_GNOSIS_CLOCK_MS: '1783000000000' })?.gnosisClockMs).toBe(1_783_000_000_000)
  })

  it('has none unless a suite names one that is a time, and none without the fixtures', () => {
    expect(parseEthTestSeam(fixtures)?.gnosisClockMs).toBeUndefined()
    for (const bad of ['soon', '-5', '0', '1.5', '']) expect(parseEthTestSeam({ ...fixtures, ORIVON_TEST_GNOSIS_CLOCK_MS: bad })?.gnosisClockMs, bad).toBeUndefined()
    expect(parseEthTestSeam({ ORIVON_TEST_GNOSIS_CLOCK_MS: '1783000000000' })).toBeUndefined()
  })
})

describe('parseEthTestSeam -- the fixture for the Swarm node\'s storage', () => {
  const fixtures = { ORIVON_TEST_ETH_FIXTURES: '{}' }
  const address = `0x${'ab'.repeat(20)}`
  const named = (over: Record<string, unknown>): Record<string, string> => ({ ...fixtures, ORIVON_TEST_SWARM_STORAGE: JSON.stringify({ node: 'http://127.0.0.1:20001/', rpc: 'http://localhost:20002', address, ...over }) })

  it('reads the node, the chain and the wallet a suite named, without a trailing slash', () => {
    expect(parseEthTestSeam(named({}))?.swarmStorage).toEqual({ node: 'http://127.0.0.1:20001', rpc: 'http://localhost:20002', address })
  })

  it('has none unless a suite names one', () => {
    expect(parseEthTestSeam(fixtures)?.swarmStorage).toBeUndefined()
    expect(parseEthTestSeam({ ...fixtures, ORIVON_TEST_SWARM_STORAGE: ' ' })?.swarmStorage).toBeUndefined()
  })

  it('throws on a fixture that is not on this computer or has no wallet address of the node', () => {
    for (const over of [{ node: 'http://example.com:80' }, { rpc: 'https://127.0.0.1:20002' }, { address: '0xABC' }, { address: `0x${'AB'.repeat(20)}` }, { node: 7 }]) {
      expect(() => parseEthTestSeam(named(over)), JSON.stringify(over)).toThrow(/ORIVON_TEST_SWARM_STORAGE/)
    }
    expect(() => parseEthTestSeam({ ...fixtures, ORIVON_TEST_SWARM_STORAGE: '[]' })).toThrow(/ORIVON_TEST_SWARM_STORAGE/)
  })
})

describe('a block the fixture node\'s code and storage answers read as proven at', () => {
  const answer = (provider: 'fixture' | 'helios', over: Record<string, unknown> = {}): EthRpcReply => ({ ok: true, result: '0x6001', answeredBy: { provider, proven: false, ...over } })

  it('reads a whole number of blocks a suite asked for, zero included', () => {
    expect(parseProvenBlock({ ORIVON_TEST_ETH_PROVEN_BLOCK: '256' })).toBe(256)
    expect(parseProvenBlock({ ORIVON_TEST_ETH_PROVEN_BLOCK: ' 7 ' })).toBe(7)
    expect(parseProvenBlock({ ORIVON_TEST_ETH_PROVEN_BLOCK: '0' })).toBe(0)
  })

  it('has none unless a suite names a block', () => {
    expect(parseProvenBlock({})).toBeUndefined()
    for (const bad of ['', ' ', 'latest', '-1', '1.5', '0x10', '1e3', '9'.repeat(16)]) expect(parseProvenBlock({ ORIVON_TEST_ETH_PROVEN_BLOCK: bad }), bad).toBeUndefined()
  })

  it('makes the fixture\'s answer for code and for storage proven at that block, and changes nothing else about it', () => {
    for (const method of ['eth_getCode', 'eth_getStorageAt']) {
      expect(provenAt(method, answer('fixture'), 256), method).toEqual({ ok: true, result: '0x6001', answeredBy: { provider: 'fixture', proven: true, block: 256 } })
    }
  })

  it('leaves the answer to any other method as it was, proof of nothing', () => {
    for (const method of ['eth_getBalance', 'eth_call', 'eth_getProof', 'eth_getLogs', 'eth_getTransactionCount', 'eth_getBlockByNumber']) {
      expect(provenAt(method, answer('fixture'), 256), method).toEqual(answer('fixture'))
    }
  })

  it('leaves a failure, an answer the light client gave and the answer of a test network as they were', () => {
    const failure: EthRpcReply = { ok: false, failure: 'unavailable', reason: 'no' }
    expect(provenAt('eth_getCode', failure, 256)).toBe(failure)
    const helios = answer('helios', { block: 9 })
    expect(provenAt('eth_getCode', helios, 256)).toBe(helios)
    const sepolia = answer('fixture', { network: 'sepolia' })
    expect(provenAt('eth_getCode', sepolia, 256)).toBe(sepolia)
  })

  it('marks nothing in a build without the compiled-in test flag, whatever the environment holds', () => {
    const before = process.env['ORIVON_TEST_ETH_PROVEN_BLOCK']
    process.env['ORIVON_TEST_ETH_PROVEN_BLOCK'] = '256'
    try {
      const reply = answer('fixture')
      expect(fixtureProvenReply('eth_getCode', reply)).toBe(reply)
      expect(fixtureProvenReply('eth_getStorageAt', reply)).toBe(reply)
    } finally {
      if (before === undefined) delete process.env['ORIVON_TEST_ETH_PROVEN_BLOCK']
      else process.env['ORIVON_TEST_ETH_PROVEN_BLOCK'] = before
    }
  })
})
