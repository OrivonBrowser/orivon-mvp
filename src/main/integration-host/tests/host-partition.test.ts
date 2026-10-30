import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { profileOfPartition, profilePartition } from '../../route/site-partition.js'
import { hostKey, hostPartition, isHostPartition, onTheFlyPartition, partitionOfKind } from '../host-partition.js'

const ORIGIN = 'https://offer.example'

describe('hostKey', () => {
  it('is the SHA-256 of the origin and the declaration id', () => {
    expect(hostKey(ORIGIN, 'resolver')).toBe(createHash('sha256').update(`${ORIGIN}#resolver`).digest('hex'))
  })

  it('differs for two declarations of one origin and for one declaration at two origins', () => {
    expect(hostKey(ORIGIN, 'resolver')).not.toBe(hostKey(ORIGIN, 'node'))
    expect(hostKey(ORIGIN, 'node')).not.toBe(hostKey('https://other.example', 'node'))
  })

  it.each([['not an origin', 'node'], [ORIGIN, 'Not Valid'], [`${ORIGIN}#x`, 'node'], [ORIGIN, '']])('is null for %s with %s', (origin, id) => {
    expect(hostKey(origin, id)).toBeNull()
  })
})

describe('hostPartition', () => {
  it('is persistent for an origin that may be remembered', () => {
    expect(hostPartition(ORIGIN, 'node')).toBe(`persist:integration-${hostKey(ORIGIN, 'node') ?? ''}`)
  })

  it.each(['http://offer.example', 'http://127.0.0.1:8080', 'https://localhost'])('is in memory for %s', (origin) => {
    expect(hostPartition(origin, 'node')).toBe(`integration-${hostKey(origin, 'node') ?? ''}`)
  })

  it('is null for a declaration that is not valid', () => {
    expect(hostPartition(ORIGIN, 'No Good')).toBeNull()
  })
})

describe('isHostPartition', () => {
  const key = 'a'.repeat(64)

  it('accepts exactly the three forms', () => {
    expect(isHostPartition(`persist:integration-${key}`)).toBe(true)
    expect(isHostPartition(`integration-${key}`)).toBe(true)
    expect(isHostPartition(`integration-otf-${key}`)).toBe(true)
  })

  it.each([
    undefined,
    '',
    'persist:integration-',
    `persist:integration-${'a'.repeat(63)}`,
    `persist:integration-${'a'.repeat(65)}`,
    `persist:integration-${'A'.repeat(64)}`,
    `persist:integration-otf-${key}`,
    `integration-otf-${'a'.repeat(63)}`,
    `integration-otf-${key}-x`,
    `persist:integration-${key}-x`,
    `x-persist:integration-${key}`,
    'persist:integration-tunnel-profile',
    'persist:third-party-tunnel-profile',
    'third-party-tunnel-profile-memory'
  ])('refuses %s: a prefix is never enough', (name) => {
    expect(isHostPartition(name)).toBe(false)
  })

  it('tells a tunnel profile and a host partition apart', () => {
    const host = hostPartition(ORIGIN, 'node') ?? ''
    expect(profileOfPartition(host)).toBeUndefined()
    expect(isHostPartition(host)).toBe(true)
    for (const profile of ['nym', 'socks5', 'direct'] as const) {
      for (const persistable of [true, false]) {
        const name = profilePartition(profile, persistable)
        expect(isHostPartition(name)).toBe(false)
        expect(profileOfPartition(name)).toBe(profile)
      }
    }
  })
})

describe('onTheFlyPartition', () => {
  it('is in memory for every origin, with the key of the declaration', () => {
    expect(onTheFlyPartition(ORIGIN, 'node')).toBe(`integration-otf-${hostKey(ORIGIN, 'node') ?? ''}`)
    expect(onTheFlyPartition('http://127.0.0.1:8080', 'node')).toBe(`integration-otf-${hostKey('http://127.0.0.1:8080', 'node') ?? ''}`)
  })

  it('is never the partition of an installed host of the same declaration', () => {
    expect(onTheFlyPartition(ORIGIN, 'node')).not.toBe(hostPartition(ORIGIN, 'node'))
    expect(partitionOfKind('installed', ORIGIN, 'node')).toBe(hostPartition(ORIGIN, 'node'))
    expect(partitionOfKind('on-the-fly', ORIGIN, 'node')).toBe(onTheFlyPartition(ORIGIN, 'node'))
  })

  it('is null for a declaration that is not valid', () => {
    expect(onTheFlyPartition(ORIGIN, 'No Good')).toBeNull()
  })
})
