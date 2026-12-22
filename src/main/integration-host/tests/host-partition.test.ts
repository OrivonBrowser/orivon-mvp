import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { TEST_HOST_MARK } from '../../../broker/policy/principal.js'
import { profileOfPartition, profilePartition } from '../../route/site-partition.js'
import { knownTunnels } from '../../route/tunnel-keys.js'
import { hostKey, hostPartition, isHostPartition, onTheFlyPartition, partitionKey, partitionOfKind, partitionsOfKind } from '../host-partition.js'

const ORIGIN = 'https://offer.example'
/** The digits of the key a session's name carries. */
const nameOf = (origin: string, id: string): string => (hostKey(origin, id) ?? '').slice(0, 32)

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
    expect(hostPartition(ORIGIN, 'node')).toBe(`persist:integration-${nameOf(ORIGIN, 'node')}`)
  })

  it.each(['http://offer.example', 'http://127.0.0.1:8080', 'https://localhost'])('is in memory for %s', (origin) => {
    expect(hostPartition(origin, 'node')).toBe(`integration-${nameOf(origin, 'node')}`)
  })

  it('is null for a declaration that is not valid', () => {
    expect(hostPartition(ORIGIN, 'No Good')).toBeNull()
  })
})

describe('isHostPartition', () => {
  const key = 'a'.repeat(32)

  it('accepts exactly the three forms', () => {
    expect(isHostPartition(`persist:integration-${key}`)).toBe(true)
    expect(isHostPartition(`integration-${key}`)).toBe(true)
    expect(isHostPartition(`integration-otf-${key}`)).toBe(true)
  })

  it.each([
    undefined,
    '',
    'persist:integration-',
    `persist:integration-${'a'.repeat(31)}`,
    `persist:integration-${'a'.repeat(33)}`,
    `persist:integration-${hostKey(ORIGIN, 'node') ?? ''}`,
    `persist:integration-${'A'.repeat(32)}`,
    `persist:integration-otf-${key}`,
    `integration-otf-${'a'.repeat(31)}`,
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
    expect(onTheFlyPartition(ORIGIN, 'node')).toBe(`integration-otf-${nameOf(ORIGIN, 'node')}`)
    expect(onTheFlyPartition('http://127.0.0.1:8080', 'node')).toBe(`integration-otf-${nameOf('http://127.0.0.1:8080', 'node')}`)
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

describe('the folder of a host\'s session on Windows', () => {
  // A path of 260 characters or more is refused unless the machine allows long ones. The deepest file the engine makes below a session's
  // folder is Cache Storage's index: `Service Worker/CacheStorage/<40 hex>/<36-character id>/index-dir/the-real-index`, measured in a host's session.
  const DEEPEST_BELOW_SESSION = `Service Worker/CacheStorage/${'a'.repeat(40)}/${'b'.repeat(36)}/index-dir/the-real-index`.length
  const LONGEST_PATH = 259
  const PROFILE_FOLDER_ROOM = 70

  it('leaves a profile folder of 70 characters room for the deepest file a host\'s storage makes; a session in memory has no folder', () => {
    const folder = (hostPartition(ORIGIN, 'node') ?? '').replace(/^persist:/, '')
    const room = LONGEST_PATH - 'Partitions/'.length - folder.length - 1 - DEEPEST_BELOW_SESSION - 1
    expect(room, folder).toBeGreaterThanOrEqual(PROFILE_FOLDER_ROOM)
  })
})

describe('the session of an instance on a tunnel\'s route', () => {
  it('is its own, apart from the declaration\'s own host and from the instance on another route, and the own host\'s name is the one it always had', () => {
    const names = [hostPartition(ORIGIN, 'node'), hostPartition(ORIGIN, 'node', 'nym'), hostPartition(ORIGIN, 'node', 'socks5'), hostPartition(ORIGIN, 'node', 'integration')]
    expect(new Set(names).size).toBe(4)
    expect(names[0]).toBe(`persist:integration-${nameOf(ORIGIN, 'node')}`)
    for (const name of names) expect(isHostPartition(name ?? undefined)).toBe(true)
  })

  it('is persistent where the declaration\'s own is, and in memory for a loopback origin', () => {
    expect(hostPartition(ORIGIN, 'node', 'nym')).toMatch(/^persist:integration-[0-9a-f]{32}$/)
    expect(hostPartition('http://127.0.0.1:8080', 'node', 'nym')).toMatch(/^integration-[0-9a-f]{32}$/)
  })

  it('is null for a declaration that is not valid, and an on-the-fly host has none of its own for a route', () => {
    expect(hostPartition(ORIGIN, 'No Good', 'nym')).toBeNull()
    expect(partitionOfKind('on-the-fly', ORIGIN, 'node', 'nym')).toBe(onTheFlyPartition(ORIGIN, 'node'))
  })

  it('lists every session a declaration may have had, for the end of the declaration to clear', () => {
    const installed = partitionsOfKind('installed', ORIGIN, 'node')
    expect(installed).toHaveLength(4)
    expect(installed[0]).toBe(hostPartition(ORIGIN, 'node'))
    expect(partitionsOfKind('on-the-fly', ORIGIN, 'node')).toEqual([onTheFlyPartition(ORIGIN, 'node')])
    expect(partitionsOfKind('installed', ORIGIN, 'No Good')).toEqual([])
  })
})

describe('the partition of the host that tests an update', () => {
  const OWN = `node${TEST_HOST_MARK}`
  const KINDS = ['installed', 'on-the-fly', 'install-check'] as const

  it('is keyed by the origin and the declaration id with the mark, and no id a declaration may hold has that key or any partition of it', () => {
    const digest = createHash('sha256').update(`${ORIGIN}#${OWN}`).digest('hex')
    expect(partitionOfKind('install-check', ORIGIN, OWN)).toBe(`persist:integration-${digest.slice(0, 32)}`)
    for (const declared of ['node', 'node.under-test', 'node-test', 'node_test', 'node.test', 'nodetest']) {
      expect(hostKey(ORIGIN, declared), declared).not.toBe(digest)
      for (const kind of KINDS) {
        const own = partitionsOfKind('install-check', ORIGIN, OWN)
        expect(own.length).toBeGreaterThan(0)
        for (const partition of partitionsOfKind(kind, ORIGIN, declared)) expect(own, `${kind} ${declared}`).not.toContain(partition)
      }
    }
  })

  it('is not the partition of the installed host of the same id, on any route, nor the site\'s own copy of it', () => {
    const installed = partitionsOfKind('installed', ORIGIN, 'node')
    const onTheFly = partitionsOfKind('on-the-fly', ORIGIN, 'node')
    const test = partitionsOfKind('install-check', ORIGIN, OWN)
    expect(installed.length).toBeGreaterThan(1)
    expect(test).toHaveLength(installed.length)
    expect(new Set([...installed, ...onTheFly, ...test]).size).toBe(installed.length + onTheFly.length + test.length)
    expect(partitionOfKind('install-check', ORIGIN, OWN)).not.toBe(partitionOfKind('install-check', ORIGIN, 'node'))
    expect(partitionOfKind('install-check', ORIGIN, OWN)).not.toBe(partitionOfKind('installed', ORIGIN, 'node'))
    expect(isHostPartition(partitionOfKind('install-check', ORIGIN, OWN) ?? '')).toBe(true)
  })

  it('is named by no function but the one an install check\'s session is made by, so a caller that takes a declaration\'s id from a row or a manifest cannot reach it', () => {
    expect(partitionOfKind('install-check', ORIGIN, OWN)).not.toBeNull()
    expect(hostKey(ORIGIN, OWN)).toBeNull()
    expect(partitionKey(ORIGIN, OWN)).toBeNull()
    expect(hostPartition(ORIGIN, OWN)).toBeNull()
    expect(onTheFlyPartition(ORIGIN, OWN)).toBeNull()
    for (const route of knownTunnels()) {
      expect(partitionKey(ORIGIN, OWN, route), route).toBeNull()
      expect(hostPartition(ORIGIN, OWN, route), route).toBeNull()
      expect(partitionOfKind('install-check', ORIGIN, OWN, route), route).not.toBeNull()
    }
  })

  it('exists for an install check only: a host of any other kind has no session named for it', () => {
    expect(partitionOfKind('install-check', ORIGIN, OWN)).not.toBeNull()
    for (const kind of ['installed', 'on-the-fly'] as const) {
      expect(partitionOfKind(kind, ORIGIN, OWN), kind).toBeNull()
      expect(partitionsOfKind(kind, ORIGIN, OWN), kind).toEqual([])
    }
    expect(onTheFlyPartition(ORIGIN, OWN)).toBeNull()
  })

  it('is distinct for two ids that share their first 53 characters, and exists for the longest id a declaration may have', () => {
    const first = `${'a'.repeat(53)}${'b'.repeat(11)}`
    const second = `${'a'.repeat(53)}${'c'.repeat(11)}`
    expect(partitionOfKind('install-check', ORIGIN, `${first}${TEST_HOST_MARK}`)).not.toBeNull()
    expect(partitionOfKind('install-check', ORIGIN, `${first}${TEST_HOST_MARK}`)).not.toBe(partitionOfKind('install-check', ORIGIN, `${second}${TEST_HOST_MARK}`))
    expect(partitionOfKind('install-check', ORIGIN, `${'a'.repeat(64)}${TEST_HOST_MARK}`)).not.toBeNull()
  })

  it.each([TEST_HOST_MARK, `node${TEST_HOST_MARK}${TEST_HOST_MARK}`, `Node${TEST_HOST_MARK}`, `${'a'.repeat(65)}${TEST_HOST_MARK}`])('has none for the id %s, which names no declaration\'s test', (id) => {
    expect(hostKey(ORIGIN, id)).toBeNull()
    expect(partitionOfKind('install-check', ORIGIN, id)).toBeNull()
    expect(partitionsOfKind('install-check', ORIGIN, id)).toEqual([])
  })
})
