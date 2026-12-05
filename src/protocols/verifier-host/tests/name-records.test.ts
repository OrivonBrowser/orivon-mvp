import { describe, expect, it } from 'vitest'
import { CID } from 'multiformats/cid'
import { sha256 } from 'multiformats/hashes/sha2'
import { ENS } from '../../tests/ens-descriptor.js'
import { defineProtocol } from '../../protocol.js'
import { ProtocolRegistry } from '../../registry.js'
import { ResolutionError } from '../../resolution/records.js'
import { referenceCid } from '../../swarm/reference.js'
import type { NameRecord } from '../../resolution/records.js'
import type { NameResolver } from '../../resolution/providers.js'
import { createFixtureResolver } from '../fixture-resolver.js'
import { answerOfRecords, nameRecords } from '../name-records.js'
import { MAX_NAME_RECORDS } from '../protocol.js'

const cid = CID.createV1(0x70, await sha256.digest(new TextEncoder().encode('site'))).toString()
const REFERENCE = 'ab'.repeat(32)
const ARWEAVE = 'a'.repeat(43)
const HASH = '1f'.repeat(20)
const BUNDLE = `sha256:${'0e'.repeat(32)}`
const fixture = { via: 'fixture' } as const
const helios = { id: 'helios', provider: 'Helios', proven: true }
const chain = (block: number, answeredBy = helios): NameRecord['provenance'] => ({ via: 'chain', block, offchain: false, answeredBy })

function registryOf (...resolvers: NameResolver[]): ProtocolRegistry {
  return new ProtocolRegistry([defineProtocol(ENS, { resolvers })])
}

const failing = (failure: ConstructorParameters<typeof ResolutionError>[0]): NameResolver => ({ id: 'ens', namespaces: ['.eth'], resolve: async () => { throw new ResolutionError(failure, `${failure} in a test`) } })

describe('the records of a name, written as addresses', () => {
  it('lists the contenthash as the owner\'s default and every text record that names content, in the order they were read', () => {
    const answer = answerOfRecords(fixtureRecords([
      ['contenthash', { kind: 'ipfs', cid }],
      ['ipfs', { kind: 'ipns-key', key: 'k51qzi5uqu5dlvj2baxnqndepeb86cbk3ng7n3i46uzyxzyqj2xjonzllnv0v8' }],
      ['bzz', { kind: 'swarm', cid: referenceCid(REFERENCE) }],
      ['arw', { kind: 'arweave', id: ARWEAVE }],
      ['magnet', { kind: 'magnet', infohash: HASH, version: 1 }],
      ['ethfs', { kind: 'ethfs', pointer: `0x${HASH}` }],
      ['https', { kind: 'url', scheme: 'https', url: 'https://example.com/site' }],
      ['http', { kind: 'url', scheme: 'http', url: 'http://example.com/site' }],
      ['ddoc', { kind: 'ddoc-root', bundleHash: BUNDLE }]
    ]))
    expect(answer.ownerDefault).toEqual({ type: 'ipfs', value: `ipfs://${cid}` })
    expect(answer.records).toEqual([
      { type: 'ipfs', value: 'ipns://k51qzi5uqu5dlvj2baxnqndepeb86cbk3ng7n3i46uzyxzyqj2xjonzllnv0v8' },
      { type: 'bzz', value: `bzz://${REFERENCE}` },
      { type: 'arw', value: `ar://${ARWEAVE}` },
      { type: 'magnet', value: `magnet:?xt=urn:btih:${HASH}` },
      { type: 'ethfs', value: `eth://0x${HASH}` },
      { type: 'https', value: 'https://example.com/site' },
      { type: 'http', value: 'http://example.com/site' },
      { type: 'ddoc', value: BUNDLE }
    ])
  })

  it('lists a name whose only record is the EthFS text record, and gives it no default', () => {
    const answer = answerOfRecords(fixtureRecords([['ethfs', { kind: 'ethfs', pointer: `0x${HASH}` }]]))
    expect(answer.ownerDefault).toBeNull()
    expect(answer.records).toEqual([{ type: 'ethfs', value: `eth://0x${HASH}` }])
  })

  it('lists the contract a name serves through web3:// as an address, on Ethereum or on EthStorage, and gives it no default', () => {
    const address = `0x${HASH}`
    const answer = answerOfRecords(fixtureRecords([['web3', { kind: 'web3', address, chain: 'eth' }]]))
    expect(answer.ownerDefault).toBeNull()
    expect(answer.records).toEqual([{ type: 'web3', value: `web3://${address}` }])
    expect(answerOfRecords(fixtureRecords([['web3', { kind: 'web3', address, chain: 'es-m' }]])).records).toEqual([{ type: 'web3', value: `web3://${address}:es-m` }])
    expect(answerOfRecords(fixtureRecords([['web3', { kind: 'web3', address, chain: 'oeth' }]])).records).toEqual([{ type: 'web3', value: `web3://${address}:oeth` }])
  })

  it('names the protocol of a contenthash by the address it is written as', () => {
    const typeOf = (pointer: NameRecord['pointer']): string | undefined => answerOfRecords(fixtureRecords([['contenthash', pointer]])).ownerDefault?.type
    expect(typeOf({ kind: 'ipns-key', key: 'k51qzi5uqu5dlvj2baxnqndepeb86cbk3ng7n3i46uzyxzyqj2xjonzllnv0v8' })).toBe('ipns')
    expect(typeOf({ kind: 'dnslink', domain: 'example.org' })).toBe('ipns')
    expect(typeOf({ kind: 'arweave', id: ARWEAVE })).toBe('arw')
    expect(typeOf({ kind: 'ethfs', pointer: `0x${HASH}` })).toBe('eth')
    expect(answerOfRecords(fixtureRecords([['contenthash', { kind: 'ethfs', pointer: `0x${HASH}` }]])).ownerDefault).toEqual({ type: 'eth', value: `eth://0x${HASH}` })
    expect(answerOfRecords(fixtureRecords([['contenthash', { kind: 'dnslink', domain: 'example.org' }]])).ownerDefault?.value).toBe('ipns://example.org')
  })

  it('leaves out what this build cannot read and what is only a link, and answers no default for such a contenthash', () => {
    const answer = answerOfRecords(fixtureRecords([
      ['contenthash', { kind: 'unsupported', protocol: 'skynet' }],
      ['link', { kind: 'link', url: 'https://example.com/about' }],
      ['bzz', { kind: 'unsupported', protocol: 'swarm (encrypted)' }],
      ['https', { kind: 'url', scheme: 'https', url: 'https://example.com/site' }]
    ]))
    expect(answer.ownerDefault).toBeNull()
    expect(answer.records).toEqual([{ type: 'https', value: 'https://example.com/site' }])
  })

  it('keeps every answer inside the bounds the module declares', () => {
    const many = Array.from({ length: MAX_NAME_RECORDS + 4 }, (_, i): [NameRecord['type'], NameRecord['pointer']] => ['https', { kind: 'url', scheme: 'https', url: `https://example.com/${String(i)}` }])
    expect(answerOfRecords(fixtureRecords(many)).records).toHaveLength(MAX_NAME_RECORDS)
    const long = `https://example.com/${'a'.repeat(2100)}`
    expect(answerOfRecords(fixtureRecords([['https', { kind: 'url', scheme: 'https', url: long }]])).records).toEqual([])
    expect(answerOfRecords(fixtureRecords([['contenthash', { kind: 'unsupported', protocol: 'skynet' }]])).provenance).toEqual({ by: 'fixture', proven: false })
  })

  it('says a fixture answer is unproven, and a node\'s answer is proven only as far as the node proves', () => {
    expect(answerOfRecords(fixtureRecords([['contenthash', { kind: 'ipfs', cid }]])).provenance).toEqual({ by: 'fixture', proven: false })
    const proven = answerOfRecords([record('contenthash', { kind: 'ipfs', cid }, chain(7))])
    expect(proven.provenance).toEqual({ by: 'Helios', proven: true, block: 7 })
    const unproven = answerOfRecords([record('contenthash', { kind: 'ipfs', cid }, chain(7, { id: 'drpc', provider: 'dRPC', proven: false }))])
    expect(unproven.provenance).toEqual({ by: 'dRPC', proven: false, block: 7 })
  })

  it('carries an installed resolver\'s word on its proof, and its block, as it gave them', () => {
    const said = (proof: { readonly proven: boolean, readonly block?: number }): NameRecord => record('contenthash', { kind: 'ipfs', cid }, { via: 'integration', provider: 'Fixture names', ...proof })
    expect(answerOfRecords([said({ proven: false })]).provenance).toEqual({ by: 'Fixture names', proven: false })
    expect(answerOfRecords([said({ proven: true })]).provenance).toEqual({ by: 'Fixture names', proven: true })
    expect(answerOfRecords([said({ proven: true, block: 18_000_000 })]).provenance).toEqual({ by: 'Fixture names', proven: true, block: 18_000_000 })
    expect(answerOfRecords([record('contenthash', { kind: 'ipfs', cid }, chain(9)), said({ proven: false, block: 8 })]).provenance).toEqual({ by: 'Helios', proven: false, block: 8 })
  })

  it('takes the weakest of mixed sources: unproven if any is, at the oldest block', () => {
    const mixed = answerOfRecords([
      record('contenthash', { kind: 'ipfs', cid }, chain(9)),
      record('https', { kind: 'url', scheme: 'https', url: 'https://example.com/' }, chain(8, { id: 'drpc', provider: 'dRPC', proven: false }))
    ])
    expect(mixed.provenance).toEqual({ by: 'Helios', proven: false, block: 8 })
    const withoutBlock = answerOfRecords([record('contenthash', { kind: 'ipfs', cid }, chain(9)), record('https', { kind: 'url', scheme: 'https', url: 'https://example.com/' }, fixture)])
    expect(withoutBlock.provenance).toEqual({ by: 'Helios', proven: false })
  })

  it('cuts the name of a node that names itself at length', () => {
    const answer = answerOfRecords([record('contenthash', { kind: 'ipfs', cid }, chain(1, { id: 'x', provider: 'N'.repeat(200), proven: true }))])
    expect(answer.provenance.by).toHaveLength(80)
  })
})

describe('asking for a name through the host', () => {
  const registry = registryOf(createFixtureResolver({ 'site.eth': { contenthash: `ipfs://${cid}`, 'content.https': 'https://example.com/app', url: 'https://example.com/about' } }))

  it('answers the records of a name the resolver holds, with the source of a test build', async () => {
    expect(await nameRecords({ kind: 'name-records', name: 'site.eth' }, registry)).toEqual({
      ok: true,
      ownerDefault: { type: 'ipfs', value: `ipfs://${cid}` },
      records: [{ type: 'https', value: 'https://example.com/app' }],
      provenance: { by: 'fixture', proven: false }
    })
  })

  it('reads a name in capitals as the name it is', async () => {
    expect(await nameRecords({ kind: 'name-records', name: 'SITE.eth' }, registry)).toMatchObject({ ok: true, ownerDefault: { type: 'ipfs' } })
  })

  it('refuses what is not a top-level-domain name this build serves, before anything is asked', async () => {
    const asked: string[] = []
    const spy = { addresses: registry.addresses, resolve: async (name: string) => { asked.push(name); return await registry.resolve(name) } }
    for (const name of ['not a name!', 'example.com', 'vitalik', 'site.eth.', '.eth', 'bafy.ipfs.orivon', `${'a'.repeat(300)}.eth`]) {
      expect(await nameRecords({ kind: 'name-records', name }, spy), name).toMatchObject({ ok: false, failure: 'refused' })
    }
    expect(asked).toEqual([])
  })

  it('answers a name with no record as an answer with none, unproven', async () => {
    const none = { ok: true, ownerDefault: null, records: [], provenance: { by: 'Orivon', proven: false } }
    expect(await nameRecords({ kind: 'name-records', name: 'nothing.eth' }, registryOf(failing('not-found')))).toEqual(none)
    expect(await nameRecords({ kind: 'name-records', name: 'nothing.eth' }, registryOf({ id: 'ens', namespaces: ['.eth'], resolve: async () => [] }))).toEqual(none)
  })

  it('maps the ways a resolution fails: a name that cannot be one is refused, a lie is unverifiable, anything else is no answer', async () => {
    const reply = async (failure: ConstructorParameters<typeof ResolutionError>[0]) => await nameRecords({ kind: 'name-records', name: 'x.eth' }, registryOf(failing(failure)))
    expect(await reply('invalid-name')).toMatchObject({ ok: false, failure: 'refused' })
    expect(await reply('unverifiable')).toMatchObject({ ok: false, failure: 'unverifiable' })
    expect(await reply('unavailable')).toMatchObject({ ok: false, failure: 'unavailable' })
    expect(await reply('not-synced')).toMatchObject({ ok: false, failure: 'unavailable' })
    const broken: NameResolver = { id: 'ens', namespaces: ['.eth'], resolve: async () => { throw new Error('a bug') } }
    expect(await nameRecords({ kind: 'name-records', name: 'x.eth' }, registryOf(broken))).toMatchObject({ ok: false, failure: 'unavailable' })
  })

  it('does not answer a name the resolvers hold nothing about as if it did not exist', async () => {
    expect(await nameRecords({ kind: 'name-records', name: 'other.eth' }, registry)).toMatchObject({ ok: false, failure: 'unavailable' })
  })

  it('stops a resolution that is no longer wanted', async () => {
    const slow = registryOf(createFixtureResolver({ 'slow.eth': { contenthash: `ipfs://${cid}`, delayMs: '5000' } }))
    const left = new AbortController()
    const asked = nameRecords({ kind: 'name-records', name: 'slow.eth' }, slow, left.signal)
    setTimeout(() => { left.abort() }, 20)
    expect(await asked).toMatchObject({ ok: false, failure: 'unavailable' })
  })
})

function record (type: NameRecord['type'], pointer: NameRecord['pointer'], provenance: NameRecord['provenance']): NameRecord {
  return { type, pointer, provenance }
}

function fixtureRecords (rows: ReadonlyArray<readonly [NameRecord['type'], NameRecord['pointer']]>): NameRecord[] {
  return rows.map(([type, pointer]) => record(type, pointer, fixture))
}
