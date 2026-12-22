import { afterEach, describe, expect, it } from 'vitest'
import { followRecordedTunnels } from '../tunnel-keys.js'
import { isHostPartition } from '../../integration-host/host-partition.js'
import { canTunnel, isProfilePartition, kindOfProfile, allProfiles, profileOf, profileOfPartition, profilePartition, profilePartitionFor, profilePartitionsHolding, profilePartitionsToClear } from '../site-partition.js'

describe('the profile an entry puts a website in', () => {
  it('is the profile of its tunnel for a tunnel entry, the direct profile for an off one, and none for a website with no entry', () => {
    expect(profileOf('nym')).toBe('nym')
    expect(profileOf('socks5')).toBe('socks5')
    expect(profileOf('integration')).toBe('integration')
    expect(profileOf('off')).toBe('direct')
    expect(profileOf(undefined)).toBeUndefined()
  })

  it('says which tunnel a profile sends through, none for the direct one', () => {
    expect(kindOfProfile('nym')).toBe('nym')
    expect(kindOfProfile('socks5')).toBe('socks5')
    expect(kindOfProfile('integration')).toBe('integration')
    expect(kindOfProfile('direct')).toBeUndefined()
  })
})

describe('the session of a profile', () => {
  it('is one persistent session per profile, shared by every website that has that entry', () => {
    expect(profilePartitionFor('nym', 'https://news.example')).toBe('persist:tunnel-profile')
    expect(profilePartitionFor('nym', 'https://other.example')).toBe('persist:tunnel-profile')
    expect(profilePartitionFor('socks5', 'https://news.example')).toBe('persist:proxy-profile')
    expect(profilePartitionFor('direct', 'https://news.example')).toBe('persist:direct-profile')
    expect(profilePartitionFor('integration', 'https://news.example')).toBe('persist:third-party-tunnel-profile')
  })

  it('is kept in memory for an origin that may not be written to disk, which a name with no persist: prefix is', () => {
    expect(profilePartitionFor('nym', 'http://news.example')).toBe('tunnel-profile-memory')
    expect(profilePartitionFor('socks5', 'http://news.example')).toBe('proxy-profile-memory')
    expect(profilePartitionFor('direct', 'http://news.example')).toBe('direct-profile-memory')
    expect(profilePartitionFor('integration', 'http://news.example')).toBe('third-party-tunnel-profile-memory')
    expect(profilePartition('nym', false)).toBe('tunnel-profile-memory')
  })

  it('is told apart from the other partitions by its name, and says which profile it is', () => {
    for (const name of ['persist:tunnel-profile', 'tunnel-profile-memory']) {
      expect(isProfilePartition(name), name).toBe(true)
      expect(profileOfPartition(name), name).toBe('nym')
    }
    for (const name of ['persist:proxy-profile', 'proxy-profile-memory']) {
      expect(isProfilePartition(name), name).toBe(true)
      expect(profileOfPartition(name), name).toBe('socks5')
    }
    for (const name of ['persist:direct-profile', 'direct-profile-memory']) expect(profileOfPartition(name), name).toBe('direct')
    for (const name of ['persist:third-party-tunnel-profile', 'third-party-tunnel-profile-memory']) {
      expect(isProfilePartition(name), name).toBe(true)
      expect(profileOfPartition(name), name).toBe('integration')
    }
    for (const other of [undefined, 'persist:app-abc', 'persist:embed-abc', 'orivon-route-tab-abc', 'persist:orivon-local-files', 'persist:site-abc', 'site-abc']) expect(isProfilePartition(other), String(other)).toBe(false)
  })
})

describe('the third-party tunnel\'s profile and the sessions of integration hosts', () => {
  const HOST = `integration-${'a'.repeat(32)}`

  it('is never taken for a host\'s session, and a host\'s session is never taken for a profile: the two matchers tell them apart by the exact name', () => {
    const profiles = ['persist:third-party-tunnel-profile', 'third-party-tunnel-profile-memory']
    const hosts = [`persist:${HOST}`, HOST]
    for (const name of profiles) {
      expect(profileOfPartition(name), name).toBe('integration')
      expect(isHostPartition(name), name).toBe(false)
    }
    for (const name of hosts) {
      expect(profileOfPartition(name), name).toBeUndefined()
      expect(isProfilePartition(name), name).toBe(false)
      expect(isHostPartition(name), name).toBe(true)
    }
  })

  it('has no name that starts with integration-, which only a host\'s session may', () => {
    for (const profile of allProfiles()) for (const persistable of [true, false]) expect(profilePartition(profile, persistable).replace(/^persist:/, ''), `${profile} ${String(persistable)}`).not.toMatch(/^integration-/)
  })
})

describe('which origins can go through the tunnel', () => {
  it('is any web origin that is not this computer', () => {
    for (const origin of ['https://news.example', 'http://news.example:8080', 'https://vitalik.eth', 'https://abc.ipfs.orivon']) expect(canTunnel(origin), origin).toBe(true)
  })

  it('is not this computer, a non-canonical origin or an address with no origin', () => {
    for (const origin of ['http://localhost:3000', 'https://app.localhost', 'http://127.0.0.1:8080', 'http://[::1]/', 'https://news.example/path', 'orivon://settings', 'about:blank', '']) expect(canTunnel(origin), origin).toBe(false)
  })
})

describe('the profile sessions a clear of site data reaches', () => {
  it('is the kept session of a profile some website has an entry in, and the memory session of a profile only when it was made in this run', () => {
    const apart = (profile: string): boolean => profile === 'nym'
    expect(profilePartitionsToClear(apart, [])).toEqual(['persist:tunnel-profile'])
    expect(profilePartitionsToClear(apart, ['tunnel-profile-memory'])).toEqual(['persist:tunnel-profile', 'tunnel-profile-memory'])
    expect(profilePartitionsToClear((profile) => profile === 'socks5', ['proxy-profile-memory'])).toEqual(['persist:proxy-profile', 'proxy-profile-memory'])
  })

  it('includes the memory session of a profile with no entry left, since it still holds what a plain-http website stored', () => {
    expect(profilePartitionsToClear(() => false, ['direct-profile-memory'])).toEqual(['direct-profile-memory'])
  })

  it('names no session that was not made, and ignores any made session that is not a profile\'s', () => {
    expect(profilePartitionsToClear(() => false, [])).toEqual([])
    expect(profilePartitionsToClear(() => false, ['persist:tunnel-profile', 'orivon-route-tab-x'])).toEqual([])
  })
})

describe('the storage of a removed tunnel', () => {
  const GONE = 't-ffffffffffffffff'
  afterEach(() => { followRecordedTunnels(() => []) })

  it('is still reached by a Delete and by Clear browsing data: its session is named from what the routes recorded', () => {
    followRecordedTunnels(() => [GONE])
    const session = profilePartition(GONE, true)
    expect(allProfiles()).toContain(GONE)
    expect(profilePartitionsToClear((profile) => profile === GONE, [])).toEqual([session])
    expect(profilePartitionsHolding('https://site.example', (_origin, profile) => profile === GONE)).toEqual([session])
    expect(profileOfPartition(session)).toBe(GONE)
  })
})
