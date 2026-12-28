import { describe, expect, it } from 'vitest'
import { canonicalHost } from '../canonical.js'
import { ChainError } from '../chain.js'
import { Web3Error } from '../errors.js'
import { openableHost, parseContentContract, resolveContentName } from '../names.js'
import { fakeNames, type NameTable } from './chain.test-helpers.js'
import { failure } from './synthetic.test-helpers.js'

const SITE = '0x2b51A751d3c7d3554E28DC72C3b032E5f56Aa656'
const STORE = '0x1e9796FA683cBDaA29B5fD5267FebED6D4b9124b'
const ALICE = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8'
const ZERO = '0x0000000000000000000000000000000000000000'

const records = (contentContract: string | null, address: string | null = ALICE) => ({ contentContract, address })

const TABLE: NameTable = {
  'plain.eth': records(SITE.toLowerCase()),
  'prefixed.eth': records(`eth:${SITE}`),
  'upper.eth': records(`ETH:${SITE}`, null),
  'storage.eth': records(`es-m:${STORE.toLowerCase()}`),
  'optimism.eth': records(`oeth:${SITE}`),
  'nova.eth': records('arb-nova:0xe4ba0e245436b737468c206ab5c8f4950597ab7f'),
  'dead.eth': records('w3q-g:0xEbcA4860ebBe969E9Bc42643fcb437879dBDa9C6'),
  'testnet.eth': records(`es-t:${SITE}`),
  'fallback.eth': records(null),
  'emptytext.eth': records(''),
  'nothing.eth': records(null, null),
  'emptyaddr.eth': records(null, ''),
  'zerorecord.eth': records(ZERO),
  'zeroaddr.eth': records(null, ZERO),
  'junk.eth': records('not an address'),
  'short.eth': records('0x1234'),
  'trailing.eth': records(`${SITE}00`),
  'twocolons.eth': records(`eth:eth:${SITE}`),
  'badaddr.eth': records(null, 'not an address'),
  'wild.eth': 'offchain'
}

const resolve = (name: string, block = 7) => resolveContentName(fakeNames(TABLE), name, block, undefined)

describe('a .eth name in a host (ERC-6821)', () => {
  it('uses the contentcontract record when it is a plain address, in any case, and gives the address in lower case', async () => {
    expect(await resolve('plain.eth')).toEqual({ kind: 'ethereum', address: SITE.toLowerCase(), via: 'contentcontract' })
  })

  it('takes eth: and an address, in any case of the label', async () => {
    expect(await resolve('prefixed.eth')).toMatchObject({ kind: 'ethereum', address: SITE.toLowerCase(), via: 'contentcontract' })
    expect(await resolve('upper.eth')).toMatchObject({ kind: 'ethereum', address: SITE.toLowerCase(), via: 'contentcontract' })
  })

  it('answers es-m as an EthStorage contract', async () => {
    expect(await resolve('storage.eth')).toEqual({ kind: 'ethstorage', address: STORE.toLowerCase(), via: 'contentcontract' })
  })

  it.each([
    ['optimism.eth', 'oeth', 10, 'Optimism'],
    ['nova.eth', 'arb-nova', 42170, 'Arbitrum Nova'],
    ['dead.eth', 'w3q-g', null, null],
    ['testnet.eth', 'es-t', 3333, 'EthStorage testnet']
  ])('refuses %s, which points at %s, and does not fall back to the address record', async (name, chain, chainId, chainName) => {
    const error = await failure(resolve(name))
    expect(error.code).toBe('unsupported-chain')
    expect(error.facts).toEqual({ chain, chainId, chainName, source: 'contentcontract' })
  })

  it('falls back to the address record when there is no contentcontract or an empty one', async () => {
    for (const name of ['fallback.eth', 'emptytext.eth']) expect(await resolve(name), name).toEqual({ kind: 'ethereum', address: ALICE.toLowerCase(), via: 'addr' })
  })

  it('is name-not-found when the name has no resolver, no record, or a zero address, in either record', async () => {
    expect((await failure(resolve('unknown.eth'))).facts).toMatchObject({ reason: 'no-resolver', name: 'unknown.eth', in: 'host' })
    for (const name of ['nothing.eth', 'emptyaddr.eth']) expect((await failure(resolve(name))).facts, name).toMatchObject({ reason: 'no-record' })
    expect((await failure(resolve('zerorecord.eth'))).facts).toMatchObject({ reason: 'zero-address' })
    expect((await failure(resolve('zeroaddr.eth'))).facts).toMatchObject({ reason: 'no-record' })
    expect((await failure(resolve('unknown.eth'))).status).toBe(404)
  })

  it.each([['junk.eth'], ['short.eth'], ['trailing.eth'], ['twocolons.eth']])('refuses the contentcontract of %s as a bad answer', async (name) => {
    const error = await failure(resolve(name))
    expect(error.code).toBe('bad-answer')
    expect(error.facts).toMatchObject({ reason: 'contentcontract' })
  })

  it('refuses an address record that is not an address', async () => {
    const error = await failure(resolve('badaddr.eth'))
    expect(error.code).toBe('bad-answer')
    expect(error.facts).toMatchObject({ reason: 'addr-record' })
  })

  it('asks the names it is handed once, at the block it is given, for the host name only', async () => {
    const names = fakeNames(TABLE)
    await resolveContentName(names, 'plain.eth', 41, undefined)
    expect(names.asked).toEqual([{ name: 'plain.eth', block: 41 }])
  })

  it('never follows an offchain lookup: a resolver that asks for one is a reverted error that says so', async () => {
    const error = await failure(resolve('wild.eth'))
    expect(error.code).toBe('reverted')
    expect(error.facts).toMatchObject({ offchainLookup: true })
  })

  it('is chain-unavailable when the names cannot be asked, and aborted when the signal is already aborted', async () => {
    const down = { resolve: () => Promise.reject(new ChainError('unavailable', 'no node')) }
    expect((await failure(resolveContentName(down, 'plain.eth', 1, undefined))).code).toBe('chain-unavailable')
    const stopped = new AbortController()
    stopped.abort()
    expect((await failure(resolveContentName(fakeNames(TABLE), 'plain.eth', 1, stopped.signal))).code).toBe('aborted')
    const odd = { resolve: () => Promise.reject(new TypeError('boom')) }
    expect((await failure(resolveContentName(odd, 'plain.eth', 1, undefined))).code).toBe('chain-unavailable')
  })
})

describe('a contentcontract value', () => {
  it('is an address, eth: and an address, es-m: and an address, or another chain\'s', () => {
    expect(parseContentContract(SITE)).toEqual({ kind: 'ethereum', address: SITE })
    expect(parseContentContract(`eth:${SITE}`)).toEqual({ kind: 'ethereum', address: SITE })
    expect(parseContentContract(`es-m:${STORE}`)).toEqual({ kind: 'ethstorage', address: STORE })
    expect(() => parseContentContract(`base:${SITE}`)).toThrow('unsupported-chain')
    expect(() => parseContentContract('')).toThrow('bad-answer')
    expect(() => parseContentContract('x'.repeat(500))).toThrow('bad-answer')
  })
})

describe('the host this build opens', () => {
  it('lower-cases a name of any ending and refuses one that has no ending', () => {
    expect(openableHost({ hostKind: 'name', host: 'PLAIN.ETH' })).toEqual({ hostKind: 'name', host: 'plain.eth' })
    expect(openableHost({ hostKind: 'name', host: 'plain.com' })).toEqual({ hostKind: 'name', host: 'plain.com' })
    expect(() => openableHost({ hostKind: 'name', host: 'eth' })).toThrow(expect.objectContaining({ code: 'invalid-url', facts: expect.objectContaining({ reason: 'name-service' }) }))
    expect(() => openableHost({ hostKind: 'name', host: '1.2.3.4' })).toThrow(Web3Error)
  })

  it.each([
    ['VITALIK.ETH', 'name', 'vitalik.eth'],
    ['vitalik.eth:1', 'name', 'vitalik.eth'],
    ['vitalik.eth:eth', 'name', 'vitalik.eth'],
    ['Vitalik.Example', 'name', 'vitalik.example'],
    ['0xD8DA6BF26964AF9D7EED9E03E53415D37AA96045', 'address', '0xd8da6bf26964af9d7eed9e03e53415d37aa96045'],
    ['0xd8da6bf26964af9d7eed9e03e53415d37aa96045:1', 'address', '0xd8da6bf26964af9d7eed9e03e53415d37aa96045']
  ])('spells %s as one canonical host', (written, hostKind, host) => {
    expect(canonicalHost(written)).toEqual({ hostKind, host })
  })

  it.each([
    ['vitalik.eth:10', 'unsupported-chain'],
    ['vitalik.eth:oeth', 'unsupported-chain'],
    ['localhost', 'invalid-url'],
    ['a b.eth', 'invalid-url'],
    ['', 'invalid-url'],
    ['0x1234', 'invalid-url'],
    ['a..eth', 'invalid-url'],
    ['a/b.eth', 'invalid-url'],
    ['a'.repeat(300), 'invalid-url']
  ])('refuses %s as %s', (written, code) => {
    expect(() => canonicalHost(written)).toThrow(expect.objectContaining({ code }))
  })
})
