import { describe, expect, it } from 'vitest'
import { isPublisher, judgePublisher, publisherOf, publisherWords } from '../publisher.js'
import type { Publisher, PublisherRead } from '../publisher.js'

const A = `0x${'a'.repeat(40)}`
const B = `0x${'b'.repeat(40)}`
const proven = (publisher: Publisher): PublisherRead => ({ ok: true, publisher, block: 1 })
const unread: PublisherRead = { ok: false, reason: 'the light client is still syncing' }

describe('comparing the publisher read now with the one recorded', () => {
  it('has no verdict on a record with no baseline, whatever was read', () => {
    expect(judgePublisher(undefined, proven({ kind: 'owner', owner: A }))).toBe('unrecorded')
    expect(judgePublisher(undefined, unread)).toBe('unrecorded')
  })

  it('treats a read that could not be proven as neither a change nor the same', () => {
    expect(judgePublisher({ kind: 'owner', owner: A }, unread)).toBe('unread')
  })

  it('is the same for the same account and the same key, and changed for another account or key', () => {
    expect(judgePublisher({ kind: 'owner', owner: A, key: 'k1' }, proven({ kind: 'owner', owner: A, key: 'k1' }))).toBe('same')
    expect(judgePublisher({ kind: 'owner', owner: A }, proven({ kind: 'owner', owner: B }))).toBe('changed')
    expect(judgePublisher({ kind: 'owner', owner: A, key: 'k1' }, proven({ kind: 'owner', owner: A, key: 'k2' }))).toBe('changed')
  })

  it('counts a key that appeared or went as a change, because the key behind the content is what the person trusted', () => {
    expect(judgePublisher({ kind: 'owner', owner: A }, proven({ kind: 'owner', owner: A, key: 'k1' }))).toBe('changed')
    expect(judgePublisher({ kind: 'owner', owner: A, key: 'k1' }, proven({ kind: 'owner', owner: A }))).toBe('changed')
  })

  it('compares an address that is its own content, and one nothing can be read of, with nothing but their kind', () => {
    expect(judgePublisher({ kind: 'fixed' }, proven({ kind: 'fixed' }))).toBe('same')
    expect(judgePublisher({ kind: 'unobservable' }, proven({ kind: 'unobservable' }))).toBe('same')
    expect(judgePublisher({ kind: 'owner', owner: A }, proven({ kind: 'fixed' }))).toBe('changed')
    expect(judgePublisher({ kind: 'fixed' }, proven({ kind: 'owner', owner: A }))).toBe('changed')
  })
})

describe('comparing the key a DNSLink names', () => {
  const KEY = 'k51qzi5uqu5dipklqpo2uq7advlajxx5wxob0mwyqbxb5zu4htblc4bjipy834'
  const OTHER = 'k51qzi5uqu5dlvj2baxnqndepeb86cbk3ng7n3i46uzyxzyqj2xjonzllnv0v8'

  it('is the same for the same key and changed for another', () => {
    expect(judgePublisher({ kind: 'dnslink', key: KEY }, proven({ kind: 'dnslink', key: KEY }))).toBe('same')
    expect(judgePublisher({ kind: 'dnslink', key: KEY }, proven({ kind: 'dnslink', key: OTHER }))).toBe('changed')
  })

  it('counts a DNSLink that names no key any more, or one that began to, as a change, and has no verdict on a lookup that failed', () => {
    expect(judgePublisher({ kind: 'dnslink', key: KEY }, proven({ kind: 'unobservable' }))).toBe('changed')
    expect(judgePublisher({ kind: 'unobservable' }, proven({ kind: 'dnslink', key: KEY }))).toBe('changed')
    expect(judgePublisher({ kind: 'dnslink', key: KEY }, unread)).toBe('unread')
  })

  it('is told to the person as a key DNS names and does not prove', () => {
    const words = publisherWords({ kind: 'dnslink', key: KEY })
    expect(words).toContain('DNS')
    expect(words).toContain('does not prove')
    expect(words).not.toMatch(/\bproven\b/)
  })
})

describe('what is accepted as a recorded publisher', () => {
  it('takes the kinds this module writes and nothing else', () => {
    expect(isPublisher({ kind: 'owner', owner: A })).toBe(true)
    expect(isPublisher({ kind: 'owner', owner: A, key: 'k51qzi5uqu5dj' })).toBe(true)
    expect(isPublisher({ kind: 'fixed' })).toBe(true)
    expect(isPublisher({ kind: 'unobservable' })).toBe(true)
    expect(isPublisher({ kind: 'dnslink', key: 'k51qzi5uqu5dj8' })).toBe(true)
  })

  it('takes an account of any namespace as the text its resolver wrote it in, and no kind but owner', () => {
    expect(isPublisher({ kind: 'owner', owner: 'abc123' })).toBe(true)
    expect(isPublisher({ kind: 'owner', owner: 'a'.repeat(90) })).toBe(true)
    expect(isPublisher({ kind: 'owner', owner: 'a'.repeat(91) })).toBe(false)
    expect(isPublisher({ kind: 'ens', owner: A })).toBe(false)
  })

  it('refuses an owner that is not lower-case text without spaces or marks, a key that is not bounded text, an extra member and a kind it does not know', () => {
    expect(isPublisher({ kind: 'owner', owner: A.toUpperCase().replace('0X', '0x') })).toBe(false)
    expect(isPublisher({ kind: 'owner', owner: 'vitalik.eth' })).toBe(false)
    expect(isPublisher({ kind: 'owner', owner: A, key: 'a b' })).toBe(false)
    expect(isPublisher({ kind: 'owner', owner: A, key: 'k'.repeat(129) })).toBe(false)
    expect(isPublisher({ kind: 'owner', owner: A, extra: 1 })).toBe(false)
    expect(isPublisher({ kind: 'fixed', owner: A })).toBe(false)
    expect(isPublisher({ kind: 'dnslink' })).toBe(false)
    expect(isPublisher({ kind: 'dnslink', key: 'a b' })).toBe(false)
    expect(isPublisher({ kind: 'dnslink', key: 'k51', owner: A })).toBe(false)
    expect(isPublisher(null)).toBe(false)
    expect(isPublisher('ens')).toBe(false)
  })

  it('reads a record stored when an account\'s publisher was kind `ens` as kind `owner`, and refuses it when the rest is not a publisher', () => {
    expect(publisherOf({ kind: 'ens', owner: A })).toEqual({ kind: 'owner', owner: A })
    expect(publisherOf({ kind: 'ens', owner: A, key: 'k51qzi5uqu5dj' })).toEqual({ kind: 'owner', owner: A, key: 'k51qzi5uqu5dj' })
    expect(publisherOf({ kind: 'owner', owner: A })).toEqual({ kind: 'owner', owner: A })
    expect(publisherOf({ kind: 'fixed' })).toEqual({ kind: 'fixed' })
    for (const given of [{ kind: 'ens', owner: 'not an address' }, { kind: 'ens', owner: A, extra: 1 }, { kind: 'ens' }, 'ens', null, undefined]) expect(publisherOf(given), JSON.stringify(given)).toBeUndefined()
  })
})
