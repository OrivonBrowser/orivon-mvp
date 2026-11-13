import { describe, expect, it } from 'vitest'
import { toHex } from '../../protocols/web3/bytes.js'
import { ChainError } from '../../protocols/web3/chain.js'
import { MAIN } from '../../protocols/web3/tests/synthetic.test-helpers.js'
import { chainOver } from '../chain.js'
import { dnsEncode, namehash, namesOver, namespaceOf } from '../names.js'
import { fakeEthereum } from './fake-ethereum.js'
import type { NameEntry } from './fake-ethereum.js'

const namesOf = (names: Record<string, NameEntry>) => namesOver(chainOver({ use: fakeEthereum({ names }).use }))

describe('the name step', () => {
  it('hashes a name as ENS does', () => {
    expect(toHex(namehash(''))).toBe('0'.repeat(64))
    expect(toHex(namehash('eth'))).toBe('93cdeb708b7545dc668eb9280176169d1c33cfd8ed6f04690a0bcc88a93fc4ae')
    expect(toHex(namehash('foo.eth'))).toBe('de9b09fd7c5f901e23a3f19fecc54828e9c848539801e86591bd9801b019f84f')
  })

  it('writes a name as DNS does', () => {
    expect(toHex(dnsEncode('foo.eth'))).toBe('03666f6f0365746800')
  })

  it('keys the lookup by the namespace a name ends in', () => {
    expect(namespaceOf('vitalik.eth')).toBe('eth')
    expect(namespaceOf('a.b.eth')).toBe('eth')
  })

  it('reads the contentcontract record before the address record, and only asks for the address when it is empty', async () => {
    const asked: string[] = []
    const ethereum = fakeEthereum({ names: { 'a.eth': { contentcontract: MAIN, addr: '0x2222222222222222222222222222222222222222' }, 'b.eth': { addr: '0x2222222222222222222222222222222222222222' } } })
    const names = namesOver(chainOver({ use: ethereum.use }))
    expect(await names.resolve('a.eth', { block: 1 })).toEqual({ contentContract: MAIN, address: null })
    asked.push(...ethereum.names)
    expect(asked).toEqual(['a.eth'])
    expect(await names.resolve('b.eth', { block: 1 })).toEqual({ contentContract: null, address: '0x2222222222222222222222222222222222222222' })
  })

  it('answers null for a name with no resolver, and a record that is not held is absent', async () => {
    const names = namesOf({ 'a.eth': 'none', 'b.eth': 'unsupported' })
    expect(await names.resolve('a.eth', { block: 1 })).toBeNull()
    expect(await names.resolve('b.eth', { block: 1 })).toEqual({ contentContract: null, address: null })
  })

  it('rejects offchain for a name whose resolver asks for a lookup, and for a namespace it does not read', async () => {
    const names = namesOf({ 'a.eth': 'offchain' })
    await expect(names.resolve('a.eth', { block: 1 })).rejects.toMatchObject({ reason: 'offchain' })
    await expect(names.resolve('a.xyz', { block: 1 })).rejects.toBeInstanceOf(ChainError)
    await expect(names.resolve('a.constructor', { block: 1 })).rejects.toMatchObject({ reason: 'invalid' })
  })
})
