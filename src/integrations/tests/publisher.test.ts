import { describe, expect, it } from 'vitest'
import { isPublisher, judgePublisher } from '../publisher.js'
import type { Publisher, PublisherRead } from '../publisher.js'

const A = `0x${'a'.repeat(40)}`
const B = `0x${'b'.repeat(40)}`
const proven = (publisher: Publisher): PublisherRead => ({ ok: true, publisher, block: 1 })
const unread: PublisherRead = { ok: false, reason: 'the light client is still syncing' }

describe('comparing the publisher read now with the one recorded', () => {
  it('has no verdict on a record with no baseline, whatever was read', () => {
    expect(judgePublisher(undefined, proven({ kind: 'ens', owner: A }))).toBe('unrecorded')
    expect(judgePublisher(undefined, unread)).toBe('unrecorded')
  })

  it('treats a read that could not be proven as neither a change nor the same', () => {
    expect(judgePublisher({ kind: 'ens', owner: A }, unread)).toBe('unread')
  })

  it('is the same for the same account and the same key, and changed for another account or key', () => {
    expect(judgePublisher({ kind: 'ens', owner: A, key: 'k1' }, proven({ kind: 'ens', owner: A, key: 'k1' }))).toBe('same')
    expect(judgePublisher({ kind: 'ens', owner: A }, proven({ kind: 'ens', owner: B }))).toBe('changed')
    expect(judgePublisher({ kind: 'ens', owner: A, key: 'k1' }, proven({ kind: 'ens', owner: A, key: 'k2' }))).toBe('changed')
  })

  it('counts a key that appeared or went as a change, because the key behind the content is what the person trusted', () => {
    expect(judgePublisher({ kind: 'ens', owner: A }, proven({ kind: 'ens', owner: A, key: 'k1' }))).toBe('changed')
    expect(judgePublisher({ kind: 'ens', owner: A, key: 'k1' }, proven({ kind: 'ens', owner: A }))).toBe('changed')
  })

  it('compares an address that is its own content, and one nothing can be read of, with nothing but their kind', () => {
    expect(judgePublisher({ kind: 'fixed' }, proven({ kind: 'fixed' }))).toBe('same')
    expect(judgePublisher({ kind: 'unobservable' }, proven({ kind: 'unobservable' }))).toBe('same')
    expect(judgePublisher({ kind: 'ens', owner: A }, proven({ kind: 'fixed' }))).toBe('changed')
    expect(judgePublisher({ kind: 'fixed' }, proven({ kind: 'ens', owner: A }))).toBe('changed')
  })
})

describe('what is accepted as a recorded publisher', () => {
  it('takes the kinds this module writes and nothing else', () => {
    expect(isPublisher({ kind: 'ens', owner: A })).toBe(true)
    expect(isPublisher({ kind: 'ens', owner: A, key: 'k51qzi5uqu5dj' })).toBe(true)
    expect(isPublisher({ kind: 'fixed' })).toBe(true)
    expect(isPublisher({ kind: 'unobservable' })).toBe(true)
  })

  it('refuses an owner that is not a lower-case address, a key that is not bounded text, an extra member and a kind it does not know', () => {
    expect(isPublisher({ kind: 'ens', owner: A.toUpperCase().replace('0X', '0x') })).toBe(false)
    expect(isPublisher({ kind: 'ens', owner: 'vitalik.eth' })).toBe(false)
    expect(isPublisher({ kind: 'ens', owner: A, key: 'a b' })).toBe(false)
    expect(isPublisher({ kind: 'ens', owner: A, key: 'k'.repeat(129) })).toBe(false)
    expect(isPublisher({ kind: 'ens', owner: A, extra: 1 })).toBe(false)
    expect(isPublisher({ kind: 'fixed', owner: A })).toBe(false)
    expect(isPublisher({ kind: 'dnslink' })).toBe(false)
    expect(isPublisher(null)).toBe(false)
    expect(isPublisher('ens')).toBe(false)
  })
})
