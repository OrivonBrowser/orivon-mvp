// The records a page may fetch by their address: a record that names its content by its hash, in the one spelling its type uses, and nothing a
// walk would have to follow or look up. What the page wrote is parsed into a pointer, and only the pointer goes on.

import { describe, expect, it } from 'vitest'
import { CID } from 'multiformats/cid'
import * as raw from 'multiformats/codecs/raw'
import { sha256 } from 'multiformats/hashes/sha2'
import { referenceCid } from '../../../packages/swarm/library/reference.js'
import { fixedRecordOf } from '../record-fetch.js'
import { arweaveContent, ipfsContent, magnetContent, swarmContent } from '../../resolution/tests/content-pointers.test-helpers.js'

const ARW = 'aB3_-'.repeat(8) + 'xyz'
const HASH_V1 = 'ab'.repeat(20)
const HASH_V2 = 'cd'.repeat(32)
const REFERENCE = '0123456789abcdef'.repeat(4)
const cid = CID.createV1(raw.code, await sha256.digest(new TextEncoder().encode('content'))).toString()
const cidV0 = 'QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG'

function fixed (recordType: string, value: string): { label: string, identity: string, record: ReturnType<typeof recordOf> } {
  const made = fixedRecordOf(recordType, value)
  if (typeof made === 'string') throw new Error(`refused: ${made}`)
  return { label: made.label, identity: made.identity, record: recordOf(made) }
}
const recordOf = (made: Exclude<ReturnType<typeof fixedRecordOf>, string>) => made.names.records[0]
const refusal = (recordType: string, value: string): string => {
  const made = fixedRecordOf(recordType, value)
  if (typeof made !== 'string') throw new Error(`accepted: ${JSON.stringify(made)}`)
  return made
}

describe('the record a page names by its address', () => {
  it('is a content id for IPFS, taken in any spelling and kept in CIDv1 base32, as the content it names', () => {
    expect(fixed('ipfs', cid)).toMatchObject({ identity: `cid:${cid}`, record: { type: 'contenthash', pointer: ipfsContent(cid), provenance: { via: 'address' } } })
    expect(fixed('ipfs', cidV0).identity).toBe(`cid:${CID.parse(cidV0).toV1().toString()}`)
  })

  it('is a reference for Swarm, as 64 hex characters or a Swarm content id', () => {
    const swarm = referenceCid(REFERENCE)
    expect(fixed('bzz', REFERENCE)).toMatchObject({ identity: `cid:${swarm}`, record: { pointer: swarmContent(swarm) } })
    expect(fixed('bzz', REFERENCE.toUpperCase()).identity).toBe(`cid:${swarm}`)
    expect(fixed('bzz', swarm).identity).toBe(`cid:${swarm}`)
  })

  it('is a 43-character transaction id for Arweave, kept as it is written because its letters carry case', () => {
    expect(fixed('arw', ARW)).toMatchObject({ identity: `arw:${ARW}`, record: { type: 'arw', pointer: arweaveContent(ARW), provenance: { via: 'address' } } })
  })

  it('is an info-hash for a torrent: bare, written as an identity, or inside a magnet link of which only the hash is kept', () => {
    expect(fixed('magnet', HASH_V1).identity).toBe(`btih:${HASH_V1}`)
    expect(fixed('magnet', `btih:${HASH_V1}`).identity).toBe(`btih:${HASH_V1}`)
    expect(fixed('magnet', `btmh:1220${HASH_V2}`)).toMatchObject({ identity: `btmh:1220${HASH_V2}`, record: { pointer: magnetContent(HASH_V2, 2) } })
    const link = fixed('magnet', `magnet:?xt=urn:btih:${HASH_V1.toUpperCase()}&dn=a%20name&tr=https%3A%2F%2Ftracker.example%2Fannounce&ws=https%3A%2F%2Fseed.example%2F`)
    expect(link.identity).toBe(`btih:${HASH_V1}`)
    // A source is handed the identity and nothing the page wrote beside it.
    expect(JSON.stringify(link.record)).not.toMatch(/tracker|seed\.example|a%20name/)
  })

  it('is kept under a label of its own that no name can be, so a mount of it is never a name\'s', () => {
    const labels = [fixed('ipfs', cid).label, fixed('arw', ARW).label, fixed('magnet', HASH_V1).label, fixed('bzz', REFERENCE).label]
    expect(new Set(labels).size).toBe(4)
    for (const label of labels) expect(label).toMatch(/^record:/)
  })

  it.each([
    ['an IPNS name', 'ipfs', `/ipns/${cid}`],
    ['a path inside content', 'ipfs', `${cid}/docs`],
    ['a DNSLink domain', 'ipfs', 'docs.example.com'],
    ['an IPNS key written as a content id', 'ipfs', 'k51qzi5uqu5dlvj2baxnqndepeb86cbk3ng7n3i46uzyxzyqj2xjonzllnv0v8'],
    ['an address', 'ipfs', `ipfs://${cid}`],
    ['text that is not a content id', 'ipfs', 'not a content id'],
    ['nothing', 'ipfs', ''],
    ['an encrypted Swarm reference', 'bzz', REFERENCE + REFERENCE],
    ['a Swarm feed', 'bzz', `${'ab'.repeat(20)}/${REFERENCE}`],
    ['a Swarm reference that is too short', 'bzz', REFERENCE.slice(1)],
    ['a transaction id that is too short', 'arw', ARW.slice(1)],
    ['a transaction id with a character it cannot hold', 'arw', `${ARW.slice(1)}.`],
    ['a path after a transaction id', 'arw', `${ARW}/index.html`],
    ['a hash that is not hexadecimal', 'magnet', 'zz'.repeat(20)],
    ['a hash of the wrong length', 'magnet', HASH_V1.slice(2)],
    ['two different hashes of one version', 'magnet', `magnet:?xt=urn:btih:${HASH_V1}&xt=urn:btih:${'ef'.repeat(20)}`],
    ['a magnet link that names no hash', 'magnet', 'magnet:?dn=only-a-name'],
    ['a web server', 'https', 'https://example.com/'],
    ['a plain web server', 'http', 'http://example.com/'],
    ['a hash tree', 'ddoc', `sha256:${'ab'.repeat(32)}`],
    ['a type this build does not know', 'ftp', 'ftp://example.com/']
  ])('is refused when it is %s', (_what, recordType, value) => {
    expect(refusal(recordType, value)).toMatch(/\S/)
  })

  it('is refused for the web in words that say a page reaches it through its own network grants', () => {
    expect(refusal('https', 'https://example.com/')).toContain('network')
  })

  it('is refused in the words of its record type: a page is told what its kind of record is', () => {
    const KEY = 'k51qzi5uqu5dlvj2baxnqndepeb86cbk3ng7n3i46uzyxzyqj2xjonzllnv0v8'
    expect(refusal('ipfs', `${cid}/docs`)).toBe('an IPFS record is a content id and nothing else: no path, no name and no key')
    expect(refusal('ipfs', KEY)).toBe('a key names something that is looked up, not content')
    expect(refusal('ipfs', 'notacontentid')).toBe('that is not a content id')
    expect(refusal('bzz', REFERENCE.slice(1))).toBe('a Swarm record is a reference of 64 hexadecimal characters or a Swarm content id')
    expect(refusal('arw', ARW.slice(1))).toBe('an Arweave record is a transaction id of 43 characters')
    expect(refusal('magnet', 'zz'.repeat(20))).toBe('a torrent record is an info-hash, bare or in a magnet link')
    expect(refusal('https', 'https://example.com/')).toBe('a page reaches the web through its own network grants, never through a fetch by address')
    expect(refusal('ethfs', `0x${'ab'.repeat(20)}`)).toBe('a ethfs record is not content a fetch by address can read')
    expect(refusal('ftp', 'ftp://example.com/')).toBe('a ftp record is not content a fetch by address can read')
  })
})
