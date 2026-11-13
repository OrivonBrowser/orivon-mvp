import { describe, expect, it } from 'vitest'
import { toHex } from '../../protocols/web3/bytes.js'
import { ChainError } from '../../protocols/web3/chain.js'
import { MAIN } from '../../protocols/web3/tests/synthetic.test-helpers.js'
import { chainOver } from '../chain.js'
import { dnsEncode, namehash, namesOver, namespaceOf } from '../names.js'
import { fakeEthereum } from './fake-ethereum.js'
import type { FakeEthereumOptions } from './fake-ethereum.js'

const ADDR = '0x2222222222222222222222222222222222222222'

function over (options: FakeEthereumOptions = {}) {
  const ethereum = fakeEthereum(options)
  return { ethereum, names: namesOver(chainOver({ use: ethereum.use }), ethereum.use) }
}

const served = (value: string) => ({ records: [{ type: 'web3', value }] })

describe('the name step', () => {
  it('hashes a name as ENS does', () => {
    expect(toHex(namehash(''))).toBe('0'.repeat(64))
    expect(toHex(namehash('eth'))).toBe('93cdeb708b7545dc668eb9280176169d1c33cfd8ed6f04690a0bcc88a93fc4ae')
    expect(toHex(namehash('foo.eth'))).toBe('de9b09fd7c5f901e23a3f19fecc54828e9c848539801e86591bd9801b019f84f')
  })

  it('writes a name as DNS does', () => {
    expect(toHex(dnsEncode('foo.eth'))).toBe('03666f6f0365746800')
  })

  it('names the namespace a name ends in', () => {
    expect(namespaceOf('vitalik.eth')).toBe('eth')
    expect(namespaceOf('a.b.eth')).toBe('eth')
  })
})

describe('a name of any namespace', () => {
  it('asks its name service through the read-only profile of NAMES_0_2 and takes the web3 record, asking Ethereum nothing', async () => {
    const { ethereum, names } = over({ services: { 'x.zone': served(`web3://${MAIN}`) } })
    expect(await names.resolve('x.zone', { block: 1 })).toEqual({ contentContract: MAIN, address: null })
    expect(ethereum.codes).toEqual(['NAMES_0_2_READONLY'])
    expect(ethereum.lookups).toEqual(['x.zone'])
    expect(ethereum.seen).toEqual([])
  })

  it('takes the record the owner set as the default when its type is web3, over the other records', async () => {
    const { names } = over({ services: { 'x.zone': { ownerDefault: { type: 'web3', value: `web3://${MAIN}` }, records: [{ type: 'web3', value: `web3://${ADDR}` }, { type: 'ipfs', value: 'ipfs://x' }] } } })
    expect(await names.resolve('x.zone', { block: 1 })).toEqual({ contentContract: MAIN, address: null })
  })

  it('keeps the chain of a contract that is not on Ethereum, for the client to open or refuse', async () => {
    const { names } = over({ services: { 'a.zone': served(`web3://${MAIN}:es-m`), 'b.zone': served(`web3://${MAIN}:10`) } })
    expect(await names.resolve('a.zone', { block: 1 })).toEqual({ contentContract: `es-m:${MAIN}`, address: null })
    expect(await names.resolve('b.zone', { block: 1 })).toEqual({ contentContract: `10:${MAIN}`, address: null })
  })

  it('has no contract for a name whose service holds no web3 record, and asks Ethereum nothing for its address', async () => {
    const { ethereum, names } = over({ services: { 'x.zone': { records: [{ type: 'ipfs', value: 'ipfs://x' }] }, 'y.zone': {} } })
    expect(await names.resolve('x.zone', { block: 1 })).toEqual({ contentContract: null, address: null })
    expect(await names.resolve('y.zone', { block: 1 })).toEqual({ contentContract: null, address: null })
    expect(ethereum.seen).toEqual([])
  })

  it('rejects a web3 record that is not a web3:// address of a contract', async () => {
    const { names } = over({ services: { 'x.zone': served('https://example.test/'), 'y.zone': served('web3://not-an-address') } })
    await expect(names.resolve('x.zone', { block: 1 })).rejects.toMatchObject({ reason: 'badAnswer' })
    await expect(names.resolve('y.zone', { block: 1 })).rejects.toMatchObject({ reason: 'badAnswer' })
  })
})

describe('a name under eth', () => {
  it('takes the web3 record ENS answers, which is its contentcontract text record, asking the Universal Resolver nothing', async () => {
    const { ethereum, names } = over({ names: { 'a.eth': { contentcontract: MAIN, addr: ADDR } } })
    expect(await names.resolve('a.eth', { block: 1 })).toEqual({ contentContract: MAIN, address: null })
    expect(ethereum.names).toEqual([])
    expect(ethereum.lookups).toEqual(['a.eth'])
  })

  it('keeps the chain label of a contentcontract record', async () => {
    const { names } = over({ names: { 'a.eth': { contentcontract: `es-m:${MAIN}` } } })
    expect(await names.resolve('a.eth', { block: 1 })).toEqual({ contentContract: `es-m:${MAIN}`, address: null })
  })

  it('reads its address record, at the block asked, when it has no web3 record', async () => {
    const { ethereum, names } = over({ names: { 'b.eth': { addr: ADDR } } })
    expect(await names.resolve('b.eth', { block: 7 })).toEqual({ contentContract: null, address: ADDR })
    expect(ethereum.names).toEqual(['b.eth'])
    expect(ethereum.seen.filter((entry) => entry.fn === 'call').map((entry) => entry.args[1])).toEqual(['0x7'])
  })

  it('answers null for a name with no resolver, and no address for a record that is not held', async () => {
    const { names } = over({ names: { 'a.eth': 'none', 'b.eth': 'unsupported', 'c.eth': {} } })
    expect(await names.resolve('a.eth', { block: 1 })).toBeNull()
    expect(await names.resolve('b.eth', { block: 1 })).toEqual({ contentContract: null, address: null })
    expect(await names.resolve('c.eth', { block: 1 })).toEqual({ contentContract: null, address: null })
  })

  it('rejects offchain for a name its service answers off the chain, and reads its address through no gateway', async () => {
    const { ethereum, names } = over({ names: { 'a.eth': 'offchain' } })
    await expect(names.resolve('a.eth', { block: 1 })).rejects.toMatchObject({ reason: 'offchain' })
    expect(ethereum.seen).toEqual([])
  })
})

describe('what the name step says when no name service answers', () => {
  const failing = (code: string) => ({ 'x.zone': { rejects: code } })

  it('rejects unavailable for a namespace no service answers for', async () => {
    const { names } = over()
    await expect(names.resolve('x.zone', { block: 1 })).rejects.toMatchObject({ reason: 'unavailable' })
  })

  it.each(['unavailable', 'timeout', 'limit', 'denied'])('rejects a call that failed with %s as the same reason, and unavailable for one that is neither a deadline nor a bound', async (code) => {
    const { names } = over({ services: failing(code) })
    const reason = code === 'timeout' || code === 'limit' ? code : 'unavailable'
    await expect(names.resolve('x.zone', { block: 1 })).rejects.toBeInstanceOf(ChainError)
    await expect(names.resolve('x.zone', { block: 1 })).rejects.toMatchObject({ reason })
  })

  it('says a name the service refuses as not a name has no resolver, as a name with no service does', async () => {
    const { names } = over({ services: failing('invalid') })
    expect(await names.resolve('x.zone', { block: 1 })).toBeNull()
  })

  it('rejects unavailable when the person granted no name lookup', async () => {
    const { names } = over({ noNames: true, services: { 'x.zone': served(`web3://${MAIN}`) } })
    await expect(names.resolve('x.zone', { block: 1 })).rejects.toMatchObject({ reason: 'unavailable' })
  })

  it('asks for the handle once for the lookups of one call', async () => {
    const { ethereum, names } = over({ services: { 'x.zone': served(`web3://${MAIN}`) } })
    await names.resolve('x.zone', { block: 1 })
    await names.resolve('x.zone', { block: 1 })
    expect(ethereum.codes).toEqual(['NAMES_0_2_READONLY'])
  })
})
