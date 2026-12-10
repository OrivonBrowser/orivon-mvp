import { describe, expect, it, vi } from 'vitest'
import { DECISION_TTL_MS, MAX_DECISIONS, NameRouter, foundDomainIn, topLevelDomainOf } from '../name-router.js'
import type { NameGroup, NameRow } from '../name-router.js'

const integration = (id: string, state: NameRow['state'] = 'on'): NameRow => ({ kind: 'integration', id, state })
const contentOnly = (id: string, state: NameRow['state'] = 'on'): NameRow => ({ kind: 'integration', id, state, noAddress: true })
const engine = (state: NameRow['state'] = 'on'): NameRow => ({ kind: 'engine', id: 'engine', state })
const group = (key: string, ...rows: NameRow[]): NameGroup => ({ key, rows })

function rig (...groups: NameGroup[]) {
  let now = 1_000
  const router = new NameRouter({ now: () => now })
  router.setGroups(groups)
  return { router, advance: (ms: number) => { now += ms } }
}

describe('the path of a group', () => {
  it('is the integration path when an integration row is above the engine, which is implicit and last when no row says otherwise', () => {
    const { router } = rig(group('.orv', integration('a')))
    expect(router.integrationDomains()).toEqual(['orivon', 'orv'])
    expect(router.engineDomains()).toEqual([])
    expect(router.pathOf('id.orv')).toBe('integration')
  })

  it('is the engine path when the engine row is above every integration', () => {
    const { router } = rig(group('.com', engine(), integration('a')))
    expect(router.engineDomains()).toEqual(['com'])
    expect(router.integrationDomains()).toEqual(['orivon'])
    expect(router.pathOf('example.com')).toBe('engine')
  })

  it('is the integration path when an integration is above the engine row', () => {
    const { router } = rig(group('.com', integration('a'), engine()))
    expect(router.pathOf('example.com')).toBe('integration')
  })

  it('is the integration path when the engine row is off, whatever stands above it: a name nobody answers never reaches DNS', () => {
    const { router } = rig(group('.com', engine('off')), group('*', integration('a'), engine('off')), group('.net', engine('off'), integration('b')))
    expect(router.integrationDomains()).toEqual(['com', 'net', 'orivon'])
    expect(router.otherPath()).toBe('integration')
    expect(router.pathOf('example.com')).toBe('integration')
  })

  it('is the engine path for a group of the engine row alone, and for a group with no row', () => {
    const { router } = rig(group('.com', engine()), group('.net'))
    expect(router.engineDomains()).toEqual(['com', 'net'])
  })

  it.each(['off', 'stopped', 'revoked'] as const)('stays the integration path when the integration above the engine is %s', (state) => {
    const { router } = rig(group('.orv', integration('a', state), engine()))
    expect(router.pathOf('id.orv')).toBe('integration')
    expect(router.integrationDomains()).toContain('orv')
  })

  it('does not special-case a built-in domain: a group claims it like any other', () => {
    const none = rig()
    expect(none.router.pathOf('vitalik.eth')).toBe('engine')
    expect(none.router.integrationDomains()).toEqual(['orivon'])
    const claimed = rig(group('.eth', integration('builtin:ens')))
    expect(claimed.router.pathOf('vitalik.eth')).toBe('integration')
  })

  it('reads a key in any spelling and merges a key given twice in the order given', () => {
    const { router } = rig(group('.ORV', integration('a')), group('orv', engine()), group('.Com', engine()), group('.com', integration('b')))
    expect(router.pathOf('x.orv')).toBe('integration')
    expect(router.pathOf('x.com')).toBe('engine')
  })

  it('leaves out a key that is no top-level domain, and never moves orivon', () => {
    const { router } = rig(group('', integration('a')), group('.a.b', integration('a')), group('.-x', integration('a')), group('.orivon', engine()))
    expect(router.integrationDomains()).toEqual(['orivon'])
    expect(router.engineDomains()).toEqual([])
  })
})

describe('the path of every other name', () => {
  it('is the engine when no group of * exists', () => {
    expect(rig().router.otherPath()).toBe('engine')
    expect(rig(group('.orv', integration('a'))).router.otherPath()).toBe('engine')
  })

  it('is the integration path with an integration above the engine in the * group', () => {
    const { router } = rig(group('*', integration('a'), engine()))
    expect(router.otherPath()).toBe('integration')
    expect(router.pathOf('example.com')).toBe('integration')
  })

  it('is the engine path with the engine above the integration in the * group', () => {
    const { router } = rig(group('*', engine(), integration('a')))
    expect(router.otherPath()).toBe('engine')
    expect(router.pathOf('example.com')).toBe('engine')
  })

  it('does not take a domain a group names, and is not itself a domain', () => {
    const { router } = rig(group('*', integration('a')), group('.com', engine()), group('.orv', integration('b')))
    expect(router.pathOf('example.com')).toBe('engine')
    expect(router.pathOf('example.net')).toBe('integration')
    expect(router.integrationDomains()).toEqual(['orivon', 'orv'])
    expect(router.engineDomains()).toEqual(['com'])
  })

  it('never takes a single label or an address', () => {
    const { router } = rig(group('*', integration('a')))
    expect(router.pathOf('localhost')).toBe('engine')
    expect(router.pathOf('printer')).toBe('engine')
    expect(router.pathOf('192.168.0.1')).toBe('engine')
    expect(router.pathOf('[::1]')).toBe('engine')
    expect(router.pathOf('2001:db8::1')).toBe('engine')
  })
})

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

describe('orivon', () => {
  it('is always on the integration path, with no group', () => {
    const { router } = rig()
    expect(router.integrationDomains()).toEqual(['orivon'])
    expect(router.pathOf('bafy.ipfs.orivon')).toBe('integration')
    expect(router.pathOf('BAFY.IPFS.ORIVON')).toBe('integration')
  })

  it('is on the integration path whatever the * group says', () => {
    const { router } = rig(group('*', engine()))
    expect(router.pathOf('bafy.ipfs.orivon')).toBe('integration')
  })
})

describe('the path of a host, in any spelling', () => {
  const { router } = rig(group('.orv', integration('a')), group('.com', engine()), group('.eth', integration('builtin:ens')))

  it('ignores case', () => {
    expect(router.pathOf('ID.ORV')).toBe('integration')
    expect(router.pathOf('Example.COM')).toBe('engine')
  })

  it('counts one or more trailing dots as the same top-level domain', () => {
    expect(router.pathOf('id.orv.')).toBe('integration')
    expect(router.pathOf('id.orv...')).toBe('integration')
    expect(router.pathOf('vitalik.eth.')).toBe('integration')
    expect(router.pathOf('example.com.')).toBe('engine')
  })

  it('counts an empty label inside or after the suffix as that top-level domain', () => {
    expect(router.pathOf('a..orv')).toBe('integration')
    expect(router.pathOf('x.orv..y')).toBe('integration')
    expect(router.pathOf('.orv')).toBe('integration')
    expect(router.pathOf('x..eth.')).toBe('integration')
    expect(router.pathOf('a..com')).toBe('engine')
  })

  it('reads the dots of other scripts as dots', () => {
    expect(router.pathOf('id。orv')).toBe('integration')
    expect(router.pathOf('id．orv｡')).toBe('integration')
  })

  it('ignores a port', () => {
    expect(router.pathOf('id.orv:443')).toBe('integration')
    expect(router.pathOf('example.com:80')).toBe('engine')
  })

  it('takes a single label for the engine, with or without a trailing dot, even when it is a claimed domain', () => {
    expect(router.pathOf('localhost')).toBe('engine')
    expect(router.pathOf('localhost.')).toBe('engine')
    expect(router.pathOf('orv')).toBe('engine')
    expect(router.pathOf('orivon.')).toBe('engine')
    expect(router.pathOf('')).toBe('engine')
    expect(router.pathOf('...')).toBe('engine')
  })

  it('takes every address literal for the engine', () => {
    for (const host of ['127.0.0.1', '10.0.0.1.', '2130706433', '0x7f.0.0.1', '[::1]', '::1', '[2001:db8::1]:443', 'fe80::1%eth0']) expect(router.pathOf(host), host).toBe('engine')
  })

  it('takes a name in neither list as every other name', () => {
    expect(router.pathOf('example.net')).toBe('engine')
    const other = rig(group('*', integration('a'), engine()), group('.com', engine()))
    expect(other.router.pathOf('example.net')).toBe('integration')
    expect(other.router.pathOf('a..net')).toBe('integration')
  })
})

describe('onChange', () => {
  it('fires when the integration set, the engine set or the path of every other name changed, and only then', () => {
    const { router } = rig(group('.orv', integration('a')))
    const heard = vi.fn()
    router.onChange(heard)
    router.setGroups([group('.orv', integration('a'))])
    router.setGroups([group('.orv', integration('b', 'off'), engine())])
    router.setGroups([group('.orv', integration('c'), integration('d', 'off'), engine('off'))])
    expect(heard).not.toHaveBeenCalled()
    router.setGroups([group('.orv', engine(), integration('a'))])
    expect(heard).toHaveBeenCalledTimes(1)
    router.setGroups([group('.orv', engine(), integration('a')), group('.sol', integration('s'))])
    expect(heard).toHaveBeenCalledTimes(2)
    router.setGroups([group('.orv', engine(), integration('a')), group('.sol', integration('s')), group('*', integration('x'))])
    expect(heard).toHaveBeenCalledTimes(3)
    router.setGroups([group('.orv', engine(), integration('a')), group('.sol', integration('s')), group('*', engine(), integration('x'))])
    expect(heard).toHaveBeenCalledTimes(4)
  })

  it('stops when told to, and one listener that throws does not keep the others from hearing', () => {
    const log = vi.fn()
    const router = new NameRouter({ log })
    const heard = vi.fn()
    router.onChange(() => { throw new Error('broken') })
    const stop = router.onChange(heard)
    router.setGroups([group('.orv', integration('a'))])
    expect(heard).toHaveBeenCalledTimes(1)
    expect(log).toHaveBeenCalledTimes(1)
    stop()
    router.setGroups([])
    expect(heard).toHaveBeenCalledTimes(1)
  })
})

describe('onRowsChange', () => {
  it('fires when a row was added, removed, reordered, switched or revoked, though no path moved, and not for the same rows again', () => {
    const { router } = rig(group('.orv', integration('a'), integration('b')))
    const heard = vi.fn()
    router.onRowsChange(heard)
    router.setGroups([group('.orv', integration('a'), integration('b'))])
    expect(heard).not.toHaveBeenCalled()
    router.setGroups([group('.orv', integration('b'), integration('a'))])
    expect(heard).toHaveBeenCalledTimes(1)
    router.setGroups([group('.orv', integration('b'), integration('a', 'off'))])
    expect(heard).toHaveBeenCalledTimes(2)
    router.setGroups([group('.orv', integration('b'), integration('a', 'revoked'))])
    expect(heard).toHaveBeenCalledTimes(3)
    router.setGroups([group('.orv', integration('b'))])
    expect(heard).toHaveBeenCalledTimes(4)
    router.setGroups([group('.orv', integration('b'), integration('c'))])
    expect(heard).toHaveBeenCalledTimes(5)
  })

  it('is heard after the listeners of onChange when a path moved with the rows, and once for the change', () => {
    const { router } = rig(group('.orv', integration('a')))
    const order: string[] = []
    router.onRowsChange(() => order.push('rows'))
    router.onChange(() => order.push('path'))
    router.setGroups([group('.orv', engine(), integration('a'))])
    expect(order).toEqual(['path', 'rows'])
  })

  it('is never told by a process that holds only sets, which has no rows to move, and stops when told to', () => {
    const router = new NameRouter()
    const heard = vi.fn()
    router.onRowsChange(heard)
    router.setPaths({ integration: ['orv', 'sol'], engine: [], other: 'engine' })
    router.setPaths({ integration: ['orv'], engine: ['sol'], other: 'integration' })
    expect(heard).not.toHaveBeenCalled()
    const later = vi.fn()
    const stop = router.onRowsChange(later)
    router.setGroups([group('.orv', integration('a'))])
    expect(later).toHaveBeenCalledTimes(1)
    stop()
    router.setGroups([])
    expect(later).toHaveBeenCalledTimes(1)
  })

  it('does not keep the others from hearing when one listener throws', () => {
    const log = vi.fn()
    const router = new NameRouter({ log })
    const heard = vi.fn()
    router.onRowsChange(() => { throw new Error('broken') })
    router.onRowsChange(heard)
    router.setGroups([group('.orv', integration('a'))])
    expect(heard).toHaveBeenCalledTimes(1)
    expect(log).toHaveBeenCalledTimes(1)
  })
})

describe('the decision of a host', () => {
  it('is none until recorded, and is read in any spelling of the host', () => {
    const { router } = rig(group('.orv', integration('a')))
    expect(router.decisionOf('id.orv', undefined)).toBeUndefined()
    router.record('ID.orv', 'content', undefined)
    expect(router.decisionOf('id.orv.', undefined)).toBe('content')
    router.record('id.orv', 'address', undefined)
    expect(router.decisionOf('id.orv', undefined)).toBe('address')
    router.record('other.orv', 'engine', undefined)
    expect(router.decisionOf('other.orv', undefined)).toBe('engine')
  })

  it('is told to whoever listens for each decision a front records, until they stop', () => {
    const { router } = rig(group('.orv', integration('a')))
    const heard: string[] = []
    const stop = router.onRecorded((host, decision) => { heard.push(`${host} ${decision}`) })
    router.record('id.orv', 'address', undefined)
    router.record('id.orv', 'address', undefined)
    router.record('other.orv', 'engine', undefined)
    stop()
    router.record('id.orv', 'content', undefined)
    expect(heard).toEqual(['id.orv address', 'id.orv address', 'other.orv engine'])
  })

  it('is recorded whatever a listener does, and a listener that throws does not stop the next', () => {
    const logged: string[] = []
    const router = new NameRouter({ log: (message) => { logged.push(message) } })
    router.setGroups([group('.orv', integration('a'))])
    const heard: string[] = []
    router.onRecorded(() => { throw new Error('listener bug') })
    router.onRecorded((host) => { heard.push(host) })
    router.record('id.orv', 'content', undefined)
    expect(router.decisionOf('id.orv', undefined)).toBe('content')
    expect(heard).toEqual(['id.orv'])
    expect(logged).toHaveLength(1)
  })

  it('expires after the time to live of the injected clock', () => {
    const { router, advance } = rig(group('.orv', integration('a')))
    router.record('id.orv', 'content', undefined)
    advance(DECISION_TTL_MS - 1)
    expect(router.decisionOf('id.orv', undefined)).toBe('content')
    advance(1)
    expect(router.decisionOf('id.orv', undefined)).toBeUndefined()
    expect(router.snapshot().decisions).toBe(0)
  })

  it('is forgotten for a domain whose path changed, and for no other', () => {
    const { router } = rig(group('.orv', integration('a')), group('.sol', integration('b')))
    router.record('id.orv', 'content', undefined)
    router.record('x.sol', 'content', undefined)
    router.setGroups([group('.orv', engine(), integration('a')), group('.sol', integration('b'))])
    expect(router.decisionOf('id.orv', undefined)).toBeUndefined()
    expect(router.decisionOf('x.sol', undefined)).toBe('content')
  })

  it('is kept when a row changed state and the path did not', () => {
    const { router } = rig(group('.orv', integration('a'), engine()))
    router.record('id.orv', 'content', undefined)
    router.setGroups([group('.orv', integration('a', 'off'), engine())])
    expect(router.decisionOf('id.orv', undefined)).toBe('content')
  })

  it('is forgotten for a domain whose integration was revoked while another row stays above the engine, and for no other', () => {
    const { router } = rig(group('.orv', integration('a'), integration('b'), engine()), group('.sol', integration('c'), engine()))
    router.record('id.orv', 'address', undefined)
    router.record('id.orv', 'content', 'nym')
    router.record('x.sol', 'address', undefined)
    router.setGroups([group('.orv', integration('a', 'revoked'), integration('b'), engine()), group('.sol', integration('c'), engine())])
    expect(router.pathOf('id.orv')).toBe('integration')
    expect(router.decisionOf('id.orv', undefined)).toBeUndefined()
    expect(router.decisionOf('id.orv', 'nym')).toBeUndefined()
    expect(router.decisionOf('x.sol', undefined)).toBe('address')
  })

  it('is forgotten for the names of every other name when an integration of that group was revoked', () => {
    const { router } = rig(group('*', integration('a'), engine()), group('.com', integration('b'), engine()))
    router.record('example.net', 'address', undefined)
    router.record('example.com', 'address', undefined)
    router.setGroups([group('*', integration('a', 'revoked'), engine()), group('.com', integration('b'), engine())])
    expect(router.decisionOf('example.net', undefined)).toBeUndefined()
    expect(router.decisionOf('example.com', undefined)).toBe('address')
  })

  it('is kept when a row that was revoked stays revoked, and when a row only stopped or went off', () => {
    const { router } = rig(group('.orv', integration('a', 'revoked'), integration('b'), engine()))
    router.record('id.orv', 'address', undefined)
    router.setGroups([group('.orv', integration('a', 'revoked'), integration('b', 'off'), engine())])
    expect(router.decisionOf('id.orv', undefined)).toBe('address')
    router.setGroups([group('.orv', integration('a', 'revoked'), integration('b', 'stopped'), engine())])
    expect(router.decisionOf('id.orv', undefined)).toBe('address')
  })

  it('is forgotten for a name that took the path of every other name when that path changed', () => {
    const { router } = rig(group('*', integration('a'), engine()))
    router.record('example.net', 'address', undefined)
    router.record('example.com', 'address', undefined)
    router.setGroups([group('*', engine(), integration('a')), group('.com', engine())])
    expect(router.decisionOf('example.net', undefined)).toBeUndefined()
    expect(router.decisionOf('example.com', undefined)).toBeUndefined()
  })

  it('is forgotten when the domain gained or lost its group', () => {
    const { router } = rig(group('.orv', integration('a')))
    router.record('id.orv', 'content', undefined)
    router.setGroups([])
    expect(router.decisionOf('id.orv', undefined)).toBeUndefined()
  })

  it('is bounded: the oldest give way', () => {
    const { router } = rig(group('.orv', integration('a')))
    for (let index = 0; index < MAX_DECISIONS + 5; index++) router.record(`h${String(index)}.orv`, 'content', undefined)
    expect(router.snapshot().decisions).toBe(MAX_DECISIONS)
    expect(router.decisionOf('h0.orv', undefined)).toBeUndefined()
    expect(router.decisionOf(`h${String(MAX_DECISIONS + 4)}.orv`, undefined)).toBe('content')
  })

  it('is kept for each route a front asked on, and read for that route alone: another front\'s answer for the same host never stands for it', () => {
    const { router } = rig(group('.orv', integration('a')))
    router.record('id.orv', 'content', undefined)
    router.record('id.orv', 'address', 'nym')
    router.record('id.orv', 'engine', 'socks5')
    expect(router.decisionOf('id.orv', undefined)).toBe('content')
    expect(router.decisionOf('id.orv', 'nym')).toBe('address')
    expect(router.decisionOf('id.orv', 'socks5')).toBe('engine')
    expect(router.decisionOf('id.orv', 'integration')).toBeUndefined()
    router.record('id.orv', 'content', 'nym')
    expect(router.decisionOf('id.orv', 'nym')).toBe('content')
    expect(router.decisionOf('id.orv', 'socks5')).toBe('engine')
    expect(router.snapshot().decisions).toBe(3)
  })

  it('is forgotten on every route for a domain whose path changed', () => {
    const { router } = rig(group('.orv', integration('a')))
    router.record('id.orv', 'content', undefined)
    router.record('id.orv', 'content', 'nym')
    router.setGroups([group('.orv', engine(), integration('a'))])
    expect(router.decisionOf('id.orv', undefined)).toBeUndefined()
    expect(router.decisionOf('id.orv', 'nym')).toBeUndefined()
  })

  it('records nothing for a host that is no host', () => {
    const { router } = rig(group('.orv', integration('a')))
    router.record('', 'content', undefined)
    router.record('...', 'content', undefined)
    expect(router.snapshot().decisions).toBe(0)
  })
})

describe('whether a front decided a host as content on any route', () => {
  it('is true while a standing content decision is held on any route, in any spelling of the host', () => {
    const { router } = rig(group('.orv', integration('a')))
    expect(router.decidedAsContent('id.orv')).toBe(false)
    router.record('id.orv', 'content', 'nym')
    expect(router.decidedAsContent('ID.orv.')).toBe(true)
    expect(router.decidedAsContent('other.orv')).toBe(false)
  })

  it('is false for a host decided an address or for the engine, and for one decision that expired', () => {
    const { router, advance } = rig(group('.orv', integration('a')))
    router.record('shop.orv', 'address', undefined)
    router.record('plain.orv', 'engine', undefined)
    router.record('old.orv', 'content', undefined)
    advance(DECISION_TTL_MS)
    expect(router.decidedAsContent('shop.orv')).toBe(false)
    expect(router.decidedAsContent('plain.orv')).toBe(false)
    expect(router.decidedAsContent('old.orv')).toBe(false)
  })

  it('does not read a host that is no name', () => {
    const { router } = rig(group('.orv', integration('a')))
    router.record('10.0.0.1', 'content', undefined)
    expect(router.decidedAsContent('10.0.0.1')).toBe(false)
  })
})

describe('the rows that answered an address', () => {
  it('are the integration rows that are on above the engine row of the host\'s own group, as they stood when the front decided', () => {
    const { router } = rig(group('.com', integration('off-one', 'off'), integration('first'), integration('second'), engine(), integration('below')))
    router.record('example.com', 'address', undefined)
    expect(router.answeredBy('example.com', undefined)).toEqual(['first', 'second'])
    expect(router.answeredBy('EXAMPLE.com.', undefined)).toEqual(['first', 'second'])
  })

  it('are read from the group of every other name for a domain with no group of its own, and from the domain\'s own group otherwise', () => {
    const { router } = rig(group('*', integration('star'), engine()), group('.net', integration('net'), engine()))
    router.record('a.example', 'address', undefined)
    router.record('a.example.net', 'address', undefined)
    expect(router.answeredBy('a.example', undefined)).toEqual(['star'])
    expect(router.answeredBy('a.example.net', undefined)).toEqual(['net'])
  })

  it('stop at a row that ends the chain, since nothing below it is asked', () => {
    const { router } = rig(group('*', integration('first'), integration('stopped', 'stopped'), integration('never'), engine()))
    router.record('example.org', 'address', undefined)
    expect(router.answeredBy('example.org', undefined)).toEqual(['first'])
  })

  it('stay what they were when the list changes afterwards, and are kept for the route that asked alone', () => {
    const { router } = rig(group('*', integration('first'), engine()))
    router.record('example.org', 'address', 'nym')
    router.setGroups([group('*', integration('second'), integration('first'), engine())])
    expect(router.answeredBy('example.org', 'nym')).toEqual(['first'])
    expect(router.answeredBy('example.org', undefined)).toEqual([])
  })

  it('are none for a decision that was not an address, for a host never decided and after the decision expires', () => {
    const { router, advance } = rig(group('*', integration('first'), engine()))
    router.record('content.example', 'content', undefined)
    router.record('engine.example', 'engine', undefined)
    router.record('address.example', 'address', undefined)
    expect(router.answeredBy('content.example', undefined)).toEqual([])
    expect(router.answeredBy('engine.example', undefined)).toEqual([])
    expect(router.answeredBy('unknown.example', undefined)).toEqual([])
    advance(DECISION_TTL_MS)
    expect(router.answeredBy('address.example', undefined)).toEqual([])
  })

  it('are a copy: changing what is read changes nothing the router holds', () => {
    const { router } = rig(group('*', integration('first'), engine()))
    router.record('example.org', 'address', undefined);
    (router.answeredBy('example.org', undefined) as string[]).push('forged')
    expect(router.answeredBy('example.org', undefined)).toEqual(['first'])
  })

  it('leave out a row that cannot answer an address, above or below one that can: it asked, and said it was not its name', () => {
    const { router } = rig(group('.ox', contentOnly('content-first'), integration('address'), contentOnly('content-after'), engine()))
    router.record('shop.ox', 'address', undefined)
    expect(router.answeredBy('shop.ox', undefined)).toEqual(['address'])
  })

  it('name every row asked when none of them can answer an address by now, so that an address answer is never attributed to no one', () => {
    const { router } = rig(group('.ox', integration('address'), engine()))
    router.record('stale.ox', 'address', undefined)
    router.setGroups([group('.ox', contentOnly('content-first'), contentOnly('content-second'), engine())])
    router.record('shop.ox', 'address', undefined)
    expect(router.answeredBy('shop.ox', undefined)).toEqual(['content-first', 'content-second'])
    expect(router.answeredBy('stale.ox', undefined)).toEqual(['address'])
  })

  it('are the same in the group of every other name', () => {
    const { router } = rig(group('*', contentOnly('content'), integration('address'), engine()))
    router.record('example.org', 'address', undefined)
    expect(router.answeredBy('example.org', undefined)).toEqual(['address'])
  })
})

describe('the answer a front gave a host', () => {
  it('holds the decision and the rows together, as the router holds them now', () => {
    const { router } = rig(group('.ox', contentOnly('content'), integration('address'), engine()))
    router.record('shop.ox', 'address', undefined)
    router.record('page.ox', 'content', undefined)
    expect(router.answerOf('shop.ox', undefined)).toEqual({ decision: 'address', rows: ['address'] })
    expect(router.answerOf('page.ox', undefined)).toEqual({ decision: 'content', rows: [] })
    expect(router.answerOf('page.ox', 'nym')).toEqual({ decision: undefined, rows: [] })
  })

  it('is none once the decision expires, and reading it renews nothing', () => {
    const { router, advance } = rig(group('.ox', integration('address'), engine()))
    router.record('shop.ox', 'address', undefined)
    advance(DECISION_TTL_MS - 1)
    expect(router.answerOf('shop.ox', undefined).decision).toBe('address')
    advance(1)
    expect(router.answerOf('shop.ox', undefined)).toEqual({ decision: undefined, rows: [] })
  })
})

describe('the providers an address answer was proven through', () => {
  it('are held with the answer, for the route that asked, and read with the decision and the rows', () => {
    const { router } = rig(group('.ox', integration('address'), engine()))
    router.record('shop.ox', 'address', undefined, ['na', 'nb'])
    expect(router.provedByOf('shop.ox', undefined)).toEqual(['na', 'nb'])
    expect(router.answerOf('shop.ox', undefined)).toEqual({ decision: 'address', rows: ['address'], provedBy: ['na', 'nb'] })
    expect(router.provedByOf('shop.ox', 'nym')).toEqual([])
  })

  it('are none for an answer that named none, for another decision and for a host never decided, and the answer is as it was', () => {
    const { router } = rig(group('.ox', integration('address'), engine()))
    router.record('shop.ox', 'address', undefined)
    router.record('page.ox', 'content', undefined, ['na'])
    router.record('game.ox', 'engine', undefined, ['na'])
    for (const host of ['shop.ox', 'page.ox', 'game.ox', 'unknown.ox']) expect(router.provedByOf(host, undefined)).toEqual([])
    expect(router.answerOf('shop.ox', undefined)).toEqual({ decision: 'address', rows: ['address'] })
  })

  it('are replaced when the host is decided again with providers of its own, and gone when it is decided as anything but an address', () => {
    const { router } = rig(group('.ox', integration('address'), engine()))
    router.record('shop.ox', 'address', undefined, ['na'])
    router.record('shop.ox', 'address', undefined, ['nb'])
    expect(router.provedByOf('shop.ox', undefined)).toEqual(['nb'])
    router.record('shop.ox', 'content', undefined, ['nb'])
    expect(router.provedByOf('shop.ox', undefined)).toEqual([])
    router.record('shop.ox', 'address', undefined)
    expect(router.provedByOf('shop.ox', undefined)).toEqual([])
  })

  it('are kept by an address answer that names none while the answer they were held with stands: a resolver\'s own cache of that answer reads through no node, and never lifts its cap', () => {
    const { router, advance } = rig(group('.ox', integration('address'), engine()))
    router.record('shop.ox', 'address', undefined, ['na'])
    router.record('shop.ox', 'address', undefined)
    expect(router.provedByOf('shop.ox', undefined)).toEqual(['na'])
    expect(router.answerOf('shop.ox', undefined)).toEqual({ decision: 'address', rows: ['address'], provedBy: ['na'] })
    // Each answer renews the decision, so a cache that answers again and again goes on holding the providers.
    advance(DECISION_TTL_MS - 1)
    router.record('shop.ox', 'address', undefined)
    advance(DECISION_TTL_MS - 1)
    router.record('shop.ox', 'address', undefined)
    expect(router.provedByOf('shop.ox', undefined)).toEqual(['na'])
  })

  it('are not kept across a decision that stood for another route, another host, another kind of answer, or that has expired', () => {
    const { router, advance } = rig(group('.ox', integration('address'), engine()))
    router.record('shop.ox', 'address', 'nym', ['na'])
    router.record('shop.ox', 'address', undefined)
    router.record('page.ox', 'address', undefined)
    expect(router.provedByOf('shop.ox', undefined)).toEqual([])
    expect(router.provedByOf('page.ox', undefined)).toEqual([])
    router.record('shop.ox', 'address', undefined, ['na'])
    router.record('shop.ox', 'content', undefined)
    router.record('shop.ox', 'address', undefined)
    expect(router.provedByOf('shop.ox', undefined)).toEqual([])
    router.record('shop.ox', 'address', undefined, ['na'])
    advance(DECISION_TTL_MS)
    router.record('shop.ox', 'address', undefined)
    expect(router.provedByOf('shop.ox', undefined)).toEqual([])
  })

  it('are none after the decision expires, and are a copy: changing what is read changes nothing the router holds', () => {
    const { router, advance } = rig(group('.ox', integration('address'), engine()))
    const given = ['na']
    router.record('shop.ox', 'address', undefined, given)
    given.push('forged');
    (router.provedByOf('shop.ox', undefined) as string[]).push('forged')
    expect(router.provedByOf('shop.ox', undefined)).toEqual(['na'])
    advance(DECISION_TTL_MS)
    expect(router.provedByOf('shop.ox', undefined)).toEqual([])
    expect(router.answerOf('shop.ox', undefined)).toEqual({ decision: undefined, rows: [] })
  })
})

describe('the snapshot', () => {
  it('holds the three sets and the count of decisions, and never a host', () => {
    const { router } = rig(group('.orv', integration('a')), group('.com', engine()), group('*', integration('x')))
    router.record('secret-name.orv', 'content', undefined)
    const snapshot = router.snapshot()
    expect(snapshot).toEqual({ integration: ['orivon', 'orv'], engine: ['com'], other: 'integration', decisions: 1, table: 'fed' })
    expect(JSON.stringify(snapshot)).not.toContain('secret-name')
  })

  it('is a copy: changing it changes nothing in the router', () => {
    const { router } = rig(group('.orv', integration('a')))
    const snapshot = router.snapshot() as unknown as { integration: string[] }
    snapshot.integration.push('com')
    expect(router.integrationDomains()).toEqual(['orivon', 'orv'])
  })
})

describe('the paths another process computed', () => {
  it('replaces the table exactly as the groups they came from do, with orivon always on the integration path', () => {
    const { router } = rig(group('.orv', integration('a')), group('.com', engine(), integration('b')), group('*', integration('c')))
    const sent = { integration: router.integrationDomains(), engine: router.engineDomains(), other: router.otherPath() }
    const mine = new NameRouter()
    mine.setPaths({ integration: sent.integration.filter((domain) => domain !== 'orivon'), engine: sent.engine, other: sent.other })
    expect(mine.integrationDomains()).toEqual(router.integrationDomains())
    expect(mine.engineDomains()).toEqual(router.engineDomains())
    expect(mine.otherPath()).toBe('integration')
    for (const host of ['id.orv', 'example.com', 'a.b.net', 'bafy.ipfs.orivon', 'localhost', '10.0.0.1']) expect(mine.pathOf(host), host).toBe(router.pathOf(host))
  })

  it('replaces the whole table each time, and tells the listeners only of a change', () => {
    const router = new NameRouter()
    const heard = vi.fn()
    router.onChange(heard)
    router.setPaths({ integration: ['orv'], engine: [], other: 'engine' })
    router.setPaths({ integration: ['orv'], engine: [], other: 'engine' })
    expect(heard).toHaveBeenCalledTimes(1)
    router.setPaths({ integration: [], engine: ['orv'], other: 'engine' })
    expect(heard).toHaveBeenCalledTimes(2)
    expect(router.pathOf('id.orv')).toBe('engine')
    expect(router.integrationDomains()).toEqual(['orivon'])
  })

  it('forgets the decision of a host whose path changed, and keeps the others', () => {
    const router = new NameRouter()
    router.setPaths({ integration: ['orv', 'ox'], engine: [], other: 'engine' })
    router.record('id.orv', 'address', undefined)
    router.record('shop.ox', 'address', undefined)
    router.setPaths({ integration: ['ox'], engine: ['orv'], other: 'engine' })
    expect(router.decisionOf('id.orv', undefined)).toBeUndefined()
    expect(router.decisionOf('shop.ox', undefined)).toBe('address')
  })
})

describe('the domains found for a proxy a process was told of', () => {
  it('are the ones the last paths named, read as the table reads a host, and none before any were', () => {
    const router = new NameRouter()
    expect(router.foundDomainOf('shop.tunnelled')).toBeUndefined()
    router.setPaths({ integration: [], engine: ['tunnelled'], other: 'engine', found: ['tunnelled', 'alt'] })
    for (const host of ['shop.tunnelled', 'SHOP.Tunnelled', 'shop.tunnelled.', 'a.b.tunnelled..', 'shop.tunnelled\u3002', 'a..tunnelled']) expect(router.foundDomainOf(host), host).toBe('.tunnelled')
    expect(router.foundDomainOf('x.alt')).toBe('.alt')
    for (const host of ['shop.example', 'tunnelled', 'tunnelled.example', 'nottunnelled', '10.0.0.1', '[::1]', '', 'shop.tunnelled.example']) expect(router.foundDomainOf(host), host).toBeUndefined()
  })

  it('are replaced whole by the next paths, which tell no listener when only they changed, and are dropped by a table computed from groups', () => {
    const router = new NameRouter()
    const heard = vi.fn()
    router.onChange(heard)
    router.setPaths({ integration: [], engine: ['tunnelled'], other: 'engine', found: ['tunnelled'] })
    heard.mockClear()
    router.setPaths({ integration: [], engine: ['tunnelled'], other: 'engine', found: ['alt'] })
    expect(heard).not.toHaveBeenCalled()
    expect(router.foundDomainOf('shop.tunnelled')).toBeUndefined()
    expect(router.foundDomainOf('shop.alt')).toBe('.alt')
    router.setPaths({ integration: [], engine: [], other: 'engine' })
    expect(router.foundDomainOf('shop.alt')).toBeUndefined()
    router.setPaths({ integration: [], engine: [], other: 'engine', found: ['alt'] })
    router.setGroups([])
    expect(router.foundDomainOf('shop.alt')).toBeUndefined()
  })

  it('give the same answer through foundDomainIn for a list held elsewhere', () => {
    expect(foundDomainIn(['tunnelled'], 'x.Tunnelled.')).toBe('.tunnelled')
    expect(foundDomainIn(['tunnelled'], 'x.other')).toBeUndefined()
    expect(foundDomainIn([], 'x.tunnelled')).toBeUndefined()
  })
})

describe('the first table', () => {
  it('is not there until a set of groups, a set of paths or a closed table is given', () => {
    const router = new NameRouter()
    expect(router.hasTable()).toBe(false)
    expect(router.snapshot().table).toBe('waiting')
    router.setGroups([])
    expect(router.hasTable()).toBe(true)
    expect(router.snapshot().table).toBe('fed')
    const paths = new NameRouter()
    paths.setPaths({ integration: [], engine: [], other: 'engine' })
    expect(paths.hasTable()).toBe(true)
    const closed = new NameRouter()
    closed.failClosed()
    expect(closed.hasTable()).toBe(true)
  })

  it('settles the promise of the first table once, with the first of them, and at once for whoever asks after', async () => {
    const router = new NameRouter()
    let settled = false
    const waiting = router.whenTable().then(() => { settled = true })
    await Promise.resolve()
    expect(settled).toBe(false)
    router.setGroups([group('.orv', integration('a'))])
    await waiting
    expect(settled).toBe(true)
    router.setGroups([])
    await router.whenTable()
  })

  it('puts every name on the integration path with nothing above to answer it when it is closed, and a table fed after replaces that', () => {
    const router = new NameRouter()
    router.setGroups([group('.com', engine(), integration('a'))])
    router.record('example.com', 'engine', undefined)
    router.failClosed()
    expect(router.snapshot()).toEqual({ integration: ['orivon'], engine: [], other: 'integration', decisions: 0, table: 'closed' })
    for (const host of ['example.com', 'shop.ox', 'id.orv', 'a.b.net']) expect(router.pathOf(host), host).toBe('integration')
    // An address and a single label are never a name of the table.
    for (const host of ['localhost', '10.0.0.1', '[::1]']) expect(router.pathOf(host), host).toBe('engine')
    router.setGroups([group('.orv', integration('a'))])
    expect(router.snapshot().table).toBe('fed')
    expect(router.pathOf('example.com')).toBe('engine')
    expect(router.pathOf('id.orv')).toBe('integration')
  })

  it('tells the listeners of a table that closes after another, as of any change of the path of every other name', () => {
    const router = new NameRouter()
    router.setGroups([])
    const heard = vi.fn()
    router.onChange(heard)
    router.failClosed()
    expect(heard).toHaveBeenCalledTimes(1)
  })
})

describe('the top-level domain of a host', () => {
  it('is its last label as the table reads it, in any spelling', () => {
    expect(topLevelDomainOf('shop.example-tld')).toBe('example-tld')
    expect(topLevelDomainOf('SHOP.Example-TLD.')).toBe('example-tld')
    expect(topLevelDomainOf('a.example-tld:8080')).toBe('example-tld')
    expect(topLevelDomainOf('a\u3002example-tld')).toBe('example-tld')
    expect(topLevelDomainOf('a..example-tld')).toBe('example-tld')
  })

  it('is nothing for an address, a single label and what is no name', () => {
    for (const host of ['example-tld', '127.0.0.1', '[::1]', '::1', '1.2.3.0x10', '', '.']) expect(topLevelDomainOf(host), host).toBeUndefined()
  })
})
