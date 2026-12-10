import { describe, expect, it } from 'vitest'
import { NameRouter } from '../name-router.js'
import type { NameGroup, NameRow } from '../name-router.js'

const integration = (id: string, state: NameRow['state'] = 'on'): NameRow => ({ kind: 'integration', id, state })
const engine = (state: NameRow['state'] = 'on'): NameRow => ({ kind: 'engine', id: 'engine', state })
const group = (key: string, ...rows: NameRow[]): NameGroup => ({ key, rows })

function rig (...groups: NameGroup[]) {
  const router = new NameRouter()
  router.setGroups(groups)
  return { router }
}

describe('whether a name resolver the person has on is asked for a host', () => {
  it('is so when the host\'s own group has an integration row that is on, above the engine row or with no engine row', () => {
    const { router } = rig(group('.orv', integration('a')), group('.com', integration('b'), engine()))
    expect(router.hasResolverFor('id.orv')).toBe(true)
    expect(router.hasResolverFor('deep.id.orv')).toBe(true)
    expect(router.hasResolverFor('example.com')).toBe(true)
  })

  it('reads the host in any spelling the table reads, and a name under a domain no group names is not served', () => {
    const { router } = rig(group('.orv', integration('a')))
    expect(router.hasResolverFor('ID.ORV')).toBe(true)
    expect(router.hasResolverFor('id.orv:8080')).toBe(true)
    expect(router.hasResolverFor('id.nobody')).toBe(false)
  })

  it.each(['off', 'stopped', 'revoked'] as const)('is not so when the only resolver is %s, though the group stays on the integration path', (state) => {
    const { router } = rig(group('.orv', integration('a', state), engine()))
    expect(router.pathOf('id.orv')).toBe('integration')
    expect(router.hasResolverFor('id.orv')).toBe(false)
  })

  it('is so while another resolver of the group stays on, and is not so when a stopped or revoked one comes first and ends the chain', () => {
    expect(rig(group('.orv', integration('a', 'off'), integration('b'), engine())).router.hasResolverFor('id.orv')).toBe(true)
    expect(rig(group('.orv', integration('a', 'stopped'), integration('b'))).router.hasResolverFor('id.orv')).toBe(false)
    expect(rig(group('.orv', integration('a', 'revoked'), integration('b'))).router.hasResolverFor('id.orv')).toBe(false)
  })

  it('is not so when the engine row stands above every resolver, or when the group has the engine row alone', () => {
    expect(rig(group('.com', engine(), integration('a'))).router.hasResolverFor('example.com')).toBe(false)
    expect(rig(group('.com', engine())).router.hasResolverFor('example.com')).toBe(false)
  })

  it('is not so for a closed group: its engine row is off and nothing above it is on, so the group stays on the integration path with no one to ask', () => {
    const { router } = rig(group('.orv', engine('off')), group('.xyz', integration('a', 'off'), engine('off')))
    expect(router.pathOf('id.orv')).toBe('integration')
    expect(router.pathOf('id.xyz')).toBe('integration')
    expect(router.hasResolverFor('id.orv')).toBe(false)
    expect(router.hasResolverFor('id.xyz')).toBe(false)
  })

  it('is so for a group whose engine row is off while a resolver above or below it is on', () => {
    expect(rig(group('.orv', integration('a'), engine('off'))).router.hasResolverFor('id.orv')).toBe(true)
    expect(rig(group('.orv', engine('off'), integration('a'))).router.hasResolverFor('id.orv')).toBe(true)
  })

  it('is never so through the group of *: a resolver placed for every other name serves no name in particular', () => {
    const { router } = rig(group('*', integration('a'), engine()), group('.orv', integration('b')))
    expect(router.otherPath()).toBe('integration')
    expect(router.pathOf('paypal.com')).toBe('integration')
    expect(router.hasResolverFor('paypal.com')).toBe(false)
    expect(router.hasResolverFor('slug.unpacked.invalid')).toBe(false)
    expect(router.hasResolverFor('x.localhost')).toBe(false)
    expect(router.hasResolverFor('id.orv')).toBe(true)
  })

  it('is not so after failClosed, where every name is on the integration path with nothing above the engine row', () => {
    const { router } = rig(group('.orv', integration('a')))
    router.failClosed()
    expect(router.pathOf('id.orv')).toBe('integration')
    expect(router.pathOf('paypal.com')).toBe('integration')
    expect(router.hasResolverFor('id.orv')).toBe(false)
    expect(router.hasResolverFor('paypal.com')).toBe(false)
  })

  it('follows a table fed again: a resolver switched off stops serving, and on again serves', () => {
    const { router } = rig(group('.orv', integration('a')))
    expect(router.hasResolverFor('id.orv')).toBe(true)
    router.setGroups([group('.orv', integration('a', 'off'))])
    expect(router.hasResolverFor('id.orv')).toBe(false)
    router.setGroups([group('.orv', integration('a'))])
    expect(router.hasResolverFor('id.orv')).toBe(true)
  })

  it('is not so for an address, a single label, the address suffix and a table that arrived as sets, which holds no rows', () => {
    const { router } = rig(group('.orv', integration('a')), group('*', integration('b')))
    for (const host of ['192.168.0.1', '[::1]', 'localhost', 'orv', 'x.ipfs.orivon', '']) expect(router.hasResolverFor(host)).toBe(false)
    const sent = new NameRouter()
    sent.setPaths({ integration: ['orv'], engine: [], other: 'engine' })
    expect(sent.pathOf('id.orv')).toBe('integration')
    expect(sent.hasResolverFor('id.orv')).toBe(false)
  })
})
