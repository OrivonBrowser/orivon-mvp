// The shape check of what the host answers to a put of a record, the list of names a site keeps, a letting go, and the node's addresses: the host is a separate process and
// its reply is read as untrusted, so each answer must have the fields the shell reads, within the bounds the lists have.
import { describe, expect, it } from 'vitest'
import { isPublished } from '../publish-reply.js'

const NAME = 'k51qzi5uqu5dh9ihj3pzdy9b88njuiyxo2gj0luujl4g1mv4rhtvqsr5hjpyl5'
const OK = { op: 'name-put', verdict: 'ok', validUntil: 1_900_000_000_000, checked: 'network', put: 'done', sequence: 3, peers: 2 }
const KEPT = { name: NAME, value: '/ipfs/bafy', sequence: 3, validUntil: 1_900_000_000_000, every: 3600, published: 1_800_000_000_000, peers: 1 }

describe('the answer to a put', () => {
  it('has a verdict, and what a done or pending put says', () => {
    expect(isPublished(OK)).toBe(true)
    expect(isPublished({ ...OK, put: 'pending', peers: undefined })).toBe(true)
    expect(isPublished({ op: 'name-put', verdict: 'stale' })).toBe(true)
    expect(isPublished({ op: 'name-put', verdict: 'stale', highest: 9 })).toBe(true)
  })

  it('is refused when a field is missing, out of its words or not a count', () => {
    for (const bad of [{ ...OK, verdict: 'maybe' }, { ...OK, checked: 'guess' }, { ...OK, put: 'later' }, { ...OK, validUntil: -1 }, { ...OK, sequence: 1.5 }, { ...OK, peers: '2' }, { op: 'name-put', verdict: 'stale', highest: 'high' }, { op: 'name-put' }]) {
      expect(isPublished(bad), JSON.stringify(bad)).toBe(false)
    }
  })
})

describe('the list of what a site keeps', () => {
  it('holds at most 64 entries, each a name, the record\'s value and end, and a period in range', () => {
    expect(isPublished({ op: 'name-kept', kept: [KEPT] })).toBe(true)
    expect(isPublished({ op: 'name-kept', kept: [] })).toBe(true)
    expect(isPublished({ op: 'name-kept', kept: Array.from({ length: 65 }, () => KEPT) })).toBe(false)
    for (const bad of [{ ...KEPT, name: 'example.com' }, { ...KEPT, every: 60 }, { ...KEPT, every: 100_000 }, { ...KEPT, validUntil: 'soon' }, { ...KEPT, value: 5 }, { ...KEPT, peers: -1 }]) {
      expect(isPublished({ op: 'name-kept', kept: [bad] }), JSON.stringify(bad)).toBe(false)
    }
  })
})

describe('letting go and the addresses', () => {
  it('says whether a name was kept, how many a forget let go of, and at most sixteen addresses of at most 512 characters', () => {
    expect(isPublished({ op: 'name-unkeep', kept: true })).toBe(true)
    expect(isPublished({ op: 'name-unkeep', kept: 'yes' })).toBe(false)
    expect(isPublished({ op: 'name-forget', count: 2 })).toBe(true)
    expect(isPublished({ op: 'name-forget', count: -1 })).toBe(false)
    expect(isPublished({ op: 'peer-addresses', peer: 'peer', addresses: ['/ip4/1.2.3.4/tcp/4/p2p/peer'] })).toBe(true)
    expect(isPublished({ op: 'peer-addresses', peer: 'peer', addresses: Array.from({ length: 17 }, () => '/a') })).toBe(false)
    expect(isPublished({ op: 'peer-addresses', peer: 'peer', addresses: ['x'.repeat(513)] })).toBe(false)
    expect(isPublished({ op: 'peer-addresses', peer: 'p'.repeat(101), addresses: [] })).toBe(false)
    expect(isPublished({ op: 'peer-addresses', peer: 'peer', addresses: [5] })).toBe(false)
  })
})
