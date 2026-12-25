import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { canonicalOwner, isPublisher, judgePublisher, MAX_OWNER, publisherOf, publisherWords, STOP_WORDS } from '../publisher.js'
import type { Publisher, PublisherRead } from '../publisher.js'

const A = `0x${'a'.repeat(40)}`
const B = `0x${'b'.repeat(40)}`
const BASE58 = 'DRpbCBMxVnDK7maPM5tGv6MvB3v1sRMC86PZ8okm21hy'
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

  it('compares an address that is its own content and one nothing can be read of as one kind, since neither names an account or a key', () => {
    expect(judgePublisher({ kind: 'fixed' }, proven({ kind: 'unobservable' }))).toBe('same')
    expect(judgePublisher({ kind: 'unobservable' }, proven({ kind: 'fixed' }))).toBe('same')
    expect(judgePublisher({ kind: 'fixed' }, proven({ kind: 'dnslink', key: 'k1' }))).toBe('changed')
    expect(judgePublisher({ kind: 'unobservable' }, proven({ kind: 'owner', owner: A }))).toBe('changed')
    expect(judgePublisher({ kind: 'owner', owner: A }, proven({ kind: 'unobservable' }))).toBe('changed')
  })
})

describe('comparing the owners of the names above a subname', () => {
  const at = (above?: ReadonlyArray<string | null>) => ({ kind: 'owner' as const, owner: A, ...(above === undefined ? {} : { above }) })

  it('is changed when a name above changes hands, whatever the subname answers', () => {
    expect(judgePublisher(at([A]), proven(at([A])))).toBe('same')
    expect(judgePublisher(at([A]), proven(at([B])))).toBe('changed')
    expect(judgePublisher(at([A, B]), proven(at([A, null])))).toBe('changed')
    expect(judgePublisher(at([A]), proven(at()))).toBe('changed')
  })

  it('has nothing to compare for a record made without them', () => {
    expect(judgePublisher(at(), proven(at([B])))).toBe('same')
  })

  it('is a record the store takes back, and says which account holds the name above', () => {
    expect(isPublisher(at([A, null]))).toBe(true)
    expect(isPublisher({ kind: 'owner', owner: A, above: [] })).toBe(false)
    expect(isPublisher({ kind: 'owner', owner: A, above: ['X'.repeat(MAX_OWNER + 1)] })).toBe(false)
    expect(publisherWords(at([B]))).toContain('the names above it held by')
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

  it('takes any account the standard allows, as the text its namespace wrote it in, and no kind but owner', () => {
    expect(isPublisher({ kind: 'owner', owner: 'abc123' })).toBe(true)
    expect(isPublisher({ kind: 'owner', owner: BASE58 })).toBe(true)
    expect(isPublisher({ kind: 'owner', owner: 'vitalik.eth' })).toBe(true)
    expect(isPublisher({ kind: 'owner', owner: 'a'.repeat(90) })).toBe(true)
    expect(isPublisher({ kind: 'ens', owner: A })).toBe(false)
  })

  it('refuses an owner longer than the standard allows or empty, one a sheet cannot show as written, and a hexadecimal account that is not in lower case', () => {
    expect(isPublisher({ kind: 'owner', owner: 'a'.repeat(91) })).toBe(false)
    for (const owner of ['abc\u202edef', 'abc\u200fdef', 'abc\ndef', 'abc\u0000def']) expect(isPublisher({ kind: 'owner', owner }), JSON.stringify(owner)).toBe(false)
    expect(isPublisher({ kind: 'owner', owner: BASE58.repeat(3) })).toBe(false)
    expect(isPublisher({ kind: 'owner', owner: '' })).toBe(false)
    expect(isPublisher({ kind: 'owner', owner: 7 })).toBe(false)
    expect(isPublisher({ kind: 'owner', owner: A.toUpperCase().replace('0X', '0x') })).toBe(false)
  })

  it('keeps the bound of an account the one the standard declares', () => {
    const standard = JSON.parse(readFileSync(new URL('../../standards/official/names-owner-0-1.json', import.meta.url), 'utf8')) as { functions: { owner: { result: { fields: { owner: { of: { maxLength: number } } } } } } }
    expect(MAX_OWNER).toBe(standard.functions.owner.result.fields.owner.of.maxLength)
  })

  it('refuses a key that is not bounded text, an extra member and a kind it does not know', () => {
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
    for (const given of [{ kind: 'ens', owner: 'a'.repeat(91) }, { kind: 'ens', owner: A, extra: 1 }, { kind: 'ens' }, 'ens', null, undefined]) expect(publisherOf(given), JSON.stringify(given)).toBeUndefined()
  })
})

describe('how an account is written in a record', () => {
  it('lower-cases a hexadecimal account and keeps every other account as its namespace wrote it', () => {
    expect(canonicalOwner(A.toUpperCase().replace('0X', '0x'))).toBe(A)
    expect(canonicalOwner(`0X${'AB'.repeat(32)}`)).toBe(`0x${'ab'.repeat(32)}`)
    expect(canonicalOwner(BASE58)).toBe(BASE58)
    expect(canonicalOwner('Alice.Eth')).toBe('Alice.Eth')
  })
})

describe('the words a stop is given', () => {
  it('has words for every reason, which the health card says after "Needs your OK: "', () => {
    expect(STOP_WORDS).toEqual({ 'new-publisher': 'new publisher', 'not-recorded': 'publisher not recorded', 'update-undone': 'update not applied' })
  })
})
