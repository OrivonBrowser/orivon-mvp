import { describe, expect, it } from 'vitest'
import { CID } from 'multiformats/cid'
import { sha256 } from 'multiformats/hashes/sha2'
import { createFixtureResolver, FIXTURE_OWNER } from '../fixture-resolver.js'
import { sourceOf } from '../name-records.js'
import { referenceCid } from '../../../packages/swarm/library/reference.js'
import { dnslinkName, ethfsFile, ipfsContent } from '../../resolution/tests/content-pointers.test-helpers.js'

const cid = CID.createV1(0x70, await sha256.digest(new TextEncoder().encode('site'))).toString()
const fixture = { via: 'fixture' }

describe('the fixture resolver', () => {
  it('maps a name given as a string to its contenthash', async () => {
    const resolver = createFixtureResolver({ 'one.eth': `ipfs://${cid}` })
    expect(await resolver.resolve('one.eth')).toEqual([{ type: 'contenthash', pointer: ipfsContent(cid), provenance: fixture }])
  })

  it('maps a name given as an object to its contenthash and every text record, in the order a chain read gives them', async () => {
    const resolver = createFixtureResolver({
      'many.eth': { url: 'https://example.com/about', 'content.https': 'https://example.com/app', 'content.ipfs': `ipfs://${cid}`, contenthash: `dnslink://example.org` }
    })
    expect(await resolver.resolve('many.eth')).toEqual([
      { type: 'contenthash', pointer: dnslinkName('example.org'), provenance: fixture },
      { type: 'ipfs', key: 'content.ipfs', pointer: ipfsContent(cid), provenance: fixture },
      { type: 'https', key: 'content.https', pointer: { kind: 'url', scheme: 'https', url: 'https://example.com/app' }, provenance: fixture },
      { type: 'link', key: 'url', pointer: { kind: 'link', url: 'https://example.com/about' }, provenance: fixture }
    ])
  })

  it('maps a name to an eth:// contenthash, and reads its content.ethfs record, as an EthFS file', async () => {
    const pointer = `0x${'5a'.repeat(20)}`
    const resolver = createFixtureResolver({ 'chain.eth': { contenthash: `eth://${pointer}`, 'content.ethfs': `eth://${pointer.toUpperCase().replace('0X', '0x')}` } })
    expect(await resolver.resolve('chain.eth')).toEqual([
      { type: 'contenthash', pointer: ethfsFile(pointer), provenance: fixture },
      { type: 'ethfs', key: 'content.ethfs', pointer: ethfsFile(pointer), provenance: fixture }
    ])
    expect(() => createFixtureResolver({ 'bad.eth': { contenthash: 'eth://snake.svg' } })).toThrow('bad.eth')
    expect(() => createFixtureResolver({ 'bad.eth': { 'content.ethfs': 'eth://snake.svg' } })).toThrow('content.ethfs')
  })

  it('needs no contenthash for an object', async () => {
    expect((await createFixtureResolver({ 'text.eth': { 'content.ipfs': cid } }).resolve('text.eth')).map((r) => r.type)).toEqual(['ipfs'])
  })

  it('does not hold a name it was not given, and says nothing about it', async () => {
    await expect(createFixtureResolver({ 'one.eth': `ipfs://${cid}` }).resolve('other.eth')).rejects.toMatchObject({ failure: 'unavailable' })
  })

  it('says its records were proven only for a name that names the account that controls it, which stands for a chain that proved them', async () => {
    const resolver = createFixtureResolver({ 'plain.eth': `ipfs://${cid}`, 'owned.eth': { contenthash: `ipfs://${cid}`, owner: FIXTURE_OWNER } })
    const sources = async (name: string) => (await resolver.resolve(name)).map((record) => sourceOf(record.provenance))
    expect(await sources('plain.eth')).toEqual([{ by: 'fixture', proven: false }])
    expect(await sources('owned.eth')).toEqual([{ by: 'fixture', proven: true }])
  })

  it('throws on a malformed entry rather than serving less than the test named', () => {
    expect(() => createFixtureResolver({ 'bad.eth': `ipfs://${cid}`, 'nodomain': `ipfs://${cid}` })).toThrow('nodomain')
    expect(() => createFixtureResolver({ 'ok.example': `ipfs://${cid}` })).not.toThrow()
    expect(() => createFixtureResolver({ 'bad.eth': 'https://example.com' })).toThrow('bad.eth')
    expect(() => createFixtureResolver({ 'bad.eth': { contenthash: 'nonsense' } })).toThrow('bad.eth')
    expect(() => createFixtureResolver({ 'bad.eth': { 'content.https': 'https://example.com/?q=1' } })).toThrow('content.https')
    expect(() => createFixtureResolver({ 'bad.eth': { 'content.nothing': 'x' } })).toThrow('content.nothing')
    expect(() => createFixtureResolver({ 'bad.eth': { url: 'javascript:alert(1)' } })).toThrow('url')
  })

  it('refuses a content id that is no real one, and a Swarm reference in any spelling but its 64 hexadecimal digits, rather than serving a name the test did not mean', () => {
    const reference = 'ab'.repeat(32)
    expect(() => createFixtureResolver({ 'ok.eth': `bzz://${reference}` })).not.toThrow()
    expect(() => createFixtureResolver({ 'bad.eth': 'ipfs://bafy' })).toThrow('bad.eth')
    expect(() => createFixtureResolver({ 'bad.eth': `bzz://${referenceCid(reference)}` })).toThrow('bad.eth')
    expect(() => createFixtureResolver({ 'bad.eth': `bzz://${reference.slice(2)}` })).toThrow('bad.eth')
  })
})
