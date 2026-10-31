import { describe, expect, it } from 'vitest'
import { CID } from 'multiformats/cid'
import { sha256 } from 'multiformats/hashes/sha2'
import { createFixtureResolver } from '../fixture-resolver.js'

const cid = CID.createV1(0x70, await sha256.digest(new TextEncoder().encode('site'))).toString()
const fixture = { via: 'fixture' }

describe('the fixture resolver', () => {
  it('maps a name given as a string to its contenthash', async () => {
    const resolver = createFixtureResolver({ 'one.eth': `ipfs://${cid}` })
    expect(await resolver.resolve('one.eth')).toEqual([{ type: 'contenthash', pointer: { kind: 'ipfs', cid }, provenance: fixture }])
  })

  it('maps a name given as an object to its contenthash and every text record, in the order a chain read gives them', async () => {
    const resolver = createFixtureResolver({
      'many.eth': { url: 'https://example.com/about', 'content.https': 'https://example.com/app', 'content.ipfs': `ipfs://${cid}`, contenthash: `dnslink://example.org` }
    })
    expect(await resolver.resolve('many.eth')).toEqual([
      { type: 'contenthash', pointer: { kind: 'dnslink', domain: 'example.org' }, provenance: fixture },
      { type: 'ipfs', key: 'content.ipfs', pointer: { kind: 'ipfs', cid }, provenance: fixture },
      { type: 'https', key: 'content.https', pointer: { kind: 'url', scheme: 'https', url: 'https://example.com/app' }, provenance: fixture },
      { type: 'link', key: 'url', pointer: { kind: 'link', url: 'https://example.com/about' }, provenance: fixture }
    ])
  })

  it('needs no contenthash for an object', async () => {
    expect((await createFixtureResolver({ 'text.eth': { 'content.ipfs': cid } }).resolve('text.eth')).map((r) => r.type)).toEqual(['ipfs'])
  })

  it('does not hold a name it was not given, and says nothing about it', async () => {
    await expect(createFixtureResolver({ 'one.eth': `ipfs://${cid}` }).resolve('other.eth')).rejects.toMatchObject({ failure: 'unavailable' })
  })

  it('throws on a malformed entry rather than serving less than the test named', () => {
    expect(() => createFixtureResolver({ 'bad.com': `ipfs://${cid}` })).toThrow('.eth')
    expect(() => createFixtureResolver({ 'bad.eth': 'https://example.com' })).toThrow('bad.eth')
    expect(() => createFixtureResolver({ 'bad.eth': { contenthash: 'nonsense' } })).toThrow('bad.eth')
    expect(() => createFixtureResolver({ 'bad.eth': { 'content.https': 'https://example.com/?q=1' } })).toThrow('content.https')
    expect(() => createFixtureResolver({ 'bad.eth': { 'content.nothing': 'x' } })).toThrow('content.nothing')
    expect(() => createFixtureResolver({ 'bad.eth': { url: 'javascript:alert(1)' } })).toThrow('url')
  })
})
