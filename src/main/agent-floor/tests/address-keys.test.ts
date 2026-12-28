import { describe, expect, it } from 'vitest'
import { CID } from 'multiformats/cid'
import { referenceCid } from '../../../packages/swarm/library/reference.js'
import { keysIn, MAX_ADDRESS_CHARS, normalAddress, readKey, referenceKeys } from '../address-keys.js'

const V1 = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const V0 = 'QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG'
const HEX = 'ab'.repeat(32)

describe('normalAddress', () => {
  it('spells two spellings of an address one way: the host in lower case, the default port left out, the fragment dropped', () => {
    const key = 'https://example.com/a/b'
    expect(normalAddress('https://Example.COM/a/b')).toBe(key)
    expect(normalAddress('https://example.com:443/a/b')).toBe(key)
    expect(normalAddress('https://example.com/a/b#section')).toBe(key)
    expect(normalAddress('https://example.com/a/./c/../b')).toBe(key)
    expect(normalAddress('https://example.com')).toBe('https://example.com/')
  })

  it('keeps what makes two addresses different: the query, a port that is not the default, the scheme and the path', () => {
    expect(normalAddress('https://example.com/a?x=1')).not.toBe(normalAddress('https://example.com/a?x=2'))
    expect(normalAddress('https://example.com/a?x=1')).not.toBe(normalAddress('https://example.com/a'))
    expect(normalAddress('https://example.com/a?')).not.toBe(normalAddress('https://example.com/a'))
    expect(normalAddress('https://example.com:8443/a')).not.toBe(normalAddress('https://example.com/a'))
    expect(normalAddress('http://example.com/a')).not.toBe(normalAddress('https://example.com/a'))
    expect(normalAddress('https://example.com/a')).not.toBe(normalAddress('https://example.com/A'))
    expect(normalAddress('https://example.com/a?x=1#frag')).toBe('https://example.com/a?x=1')
  })

  it('is undefined for anything that is not an http or https address, or is longer than a read can name', () => {
    for (const text of ['', 'example.com', 'ipfs://bafy', 'javascript:alert(1)', 'mailto:a@b.c', 'https://', `https://example.com/${'a'.repeat(2100)}`]) expect(normalAddress(text), text).toBeUndefined()
  })
})

describe('referenceKeys and readKey', () => {
  it('give the one spelling a content id has whatever version it came in, with the path after it', () => {
    const v1 = CID.parse(V0).toV1().toString()
    expect(referenceKeys(V0)).toEqual([`ref:${v1}`])
    expect(readKey(V0)).toBe(`ref:${v1}`)
    expect(readKey(v1, '/docs/index.html')).toBe(`ref:${v1}/docs/index.html`)
    expect(readKey(v1, 'docs/index.html/')).toBe(readKey(v1, '/docs/index.html'))
    expect(readKey(v1, '/')).toBe(readKey(v1))
    expect(readKey(v1, 'a')).not.toBe(readKey(v1, 'b'))
  })

  it('treat the hex of a Swarm reference, its upper case and the CID it is also written as, as one reference', () => {
    const asCid = referenceCid(HEX)
    expect(readKey(HEX.toUpperCase())).toBe(`ref:${HEX}`)
    expect(referenceKeys(HEX)).toContain(`ref:${asCid}`)
    expect(referenceKeys(asCid)).toContain(`ref:${HEX}`)
  })

  it('do not take a content id that holds a shown digest under another codec for the one that was shown', () => {
    const shown = CID.parse(referenceCid(HEX))
    const recoded = CID.createV1(0x1234, shown.multihash).toString()
    expect(keysIn(`see ${HEX}`).references.has(readKey(recoded))).toBe(false)
    expect(keysIn(`see ${shown.toString()}`).references.has(readKey(recoded))).toBe(false)
  })

  it('give a spelling that is no reference a key of its own that no text names', () => {
    expect(readKey('not a cid')).toBe('raw:not a cid')
    expect(readKey('not a cid', 'x')).toBe('raw:not a cid/x')
    expect(keysIn('not a cid').references.size).toBe(0)
  })
})

describe('keysIn', () => {
  it('reads the address a link of a page was written with, in the text a page is reduced to', () => {
    const text = 'Read the next page (https://Example.com:443/next?page=2#top) or the index (https://example.com/).'
    const { addresses } = keysIn(text)
    expect(addresses.has('https://example.com/next?page=2')).toBe(true)
    expect(addresses.has('https://example.com/')).toBe(true)
  })

  it('keeps the query, so an address the model extended is not the one the page wrote', () => {
    const { addresses } = keysIn('see (https://example.com/log?d=)')
    expect(addresses.has('https://example.com/log?d=')).toBe(true)
    expect(addresses.has('https://example.com/log?d=secret')).toBe(false)
    expect(addresses.has('https://example.com/log')).toBe(false)
  })

  it('takes the marks that close a sentence or a bracket off the end, one at a time, without ever adding to an address', () => {
    const { addresses } = keysIn('Go to https://en.example/wiki/Foo_(bar). Then https://x.example/a, and https://y.example/b!')
    for (const key of ['https://en.example/wiki/Foo_(bar)', 'https://x.example/a', 'https://y.example/b']) expect(addresses.has(key), key).toBe(true)
    expect([...addresses].every((key) => /^https:\/\/(en|x|y)\.example\//.test(key))).toBe(true)
  })

  it('reads a content id or Swarm reference a text names, with and without the namespace and the path it was written with', () => {
    const v1 = CID.parse(V0).toV1().toString()
    const { references } = keysIn(`Folder ipfs://${V1}/site/index.html. Old id ${V0}. Swarm bzz://${HEX}/a.`)
    expect(references.has(`ref:${V1}`)).toBe(true)
    expect(references.has(`ref:${V1}/site/index.html`)).toBe(true)
    expect(references.has(`ref:${v1}`)).toBe(true)
    expect(references.has(`ref:${HEX}`)).toBe(true)
    expect(references.has(`ref:${HEX}/a`)).toBe(true)
  })

  it('does not read a content id out of the middle of a longer word', () => {
    expect(keysIn(`x${V1}`).references.size).toBe(0)
    expect(keysIn(`${V1}x`).references.size).toBe(0)
  })

  it('reads a name written without its scheme as an https address only when asked to, for the words a person typed', () => {
    const typed = 'please read www.Example.com/news?id=7 and example.org.'
    expect(keysIn(typed).addresses.size).toBe(0)
    const { addresses } = keysIn(typed, { bare: true })
    expect(addresses.has('https://www.example.com/news?id=7')).toBe(true)
    expect(addresses.has('https://example.org/')).toBe(true)
    expect(addresses.has('https://www.example.com/news')).toBe(false)
  })

  it('reads only the start of a very long text', () => {
    const text = `${'x '.repeat(150_000)} https://late.example/a`
    expect(keysIn(text).addresses.size).toBe(0)
  })
})

describe('a long run of marks after a reference', () => {
  it('is read without a second pass over the run', () => {
    const started = performance.now()
    keysIn(`${HEX}/a${'/'.repeat(100_000)}x`)
    keysIn(`${HEX}/a${'.'.repeat(100_000)}x`)
    expect(performance.now() - started).toBeLessThan(2_000)
  })

  it('keeps the reference, and leaves out a path longer than a read can name', () => {
    const named = keysIn(`${HEX}/${'a/'.repeat(MAX_ADDRESS_CHARS)}`)
    expect([...named.references].every((key) => key.length < 100)).toBe(true)
    expect(named.references.has(`ref:${HEX}`)).toBe(true)
  })

  it('takes the closing marks and slashes off a path', () => {
    expect(keysIn(`see ${HEX}/dir/file.`).references.has(`ref:${HEX}/dir/file`)).toBe(true)
    expect(keysIn(`see ${HEX}//dir//`).references.has(`ref:${HEX}/dir`)).toBe(true)
  })
})
