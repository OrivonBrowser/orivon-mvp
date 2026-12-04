import { describe, expect, it } from 'vitest'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { egressReach, egressReachKey, holdsEgress, hostEgress, reachEndsHost } from '../egress-grant.js'
import { REACH_CLASS_BY_TYPE } from '../reach-tables.js'
import { ORIGIN, OTHER_ORIGIN, builtIn, cryptoDeclaration, grantFor, installed, nodeDeclaration, resolverDeclaration, seeded } from './support.js'
import type { ProtocolIntegration } from '../../../contracts/index.js'
import type { IntegrationGrant } from '../../../integrations/grant-record.js'
import { declarationHashOf } from '../../../loader/manifest/integrations.js'

const node = nodeDeclaration('node', ['BTC_NET_0_1'])
const principalOf = (id: string, origin = ORIGIN): string => integrationPrincipal(origin, id) ?? ''

function serviceOf (entries: readonly IntegrationEntry[], ...records: IntegrationGrant[]): Parameters<typeof holdsEgress>[0] {
  return { entries: () => entries, grants: { get: (principal: string) => records.find((record) => record.principal === principal) } as never }
}

describe('whether an installed integration may reach the network now', () => {
  it('does, for a Network node whose row is on and whose record holds the grant of its type', () => {
    const entries = seeded(installed(node, 'BTC_NET_0_1'))

    expect(holdsEgress(serviceOf(entries, grantFor(node)), principalOf('node'))).toBe(true)
  })

  it('does not, without a record', () => {
    expect(holdsEgress(serviceOf(seeded(installed(node, 'BTC_NET_0_1'))), principalOf('node'))).toBe(false)
  })

  it('does not, when the person switched its grant off', () => {
    const off = grantFor(node, ORIGIN, { grants: [{ id: 'network-node', risk: 8, optional: false, on: false }] })

    expect(holdsEgress(serviceOf(seeded(installed(node, 'BTC_NET_0_1')), off), principalOf('node'))).toBe(false)
  })

  it('does not, when every row of it is off', () => {
    const entries = seeded(installed(node, 'BTC_NET_0_1')).map((entry) => ({ ...entry, state: 'off' as const }))

    expect(holdsEgress(serviceOf(entries, grantFor(node)), principalOf('node'))).toBe(false)
  })

  it('does not, when the record is of another type than the row', () => {
    const entries = seeded(installed(node, 'BTC_NET_0_1'))
    const stale = grantFor(node, ORIGIN, { type: 'crypto' })

    expect(holdsEgress(serviceOf(entries, stale), principalOf('node'))).toBe(false)
  })

  it('does not, for a type that never reaches the network, whatever its record says', () => {
    const logic = cryptoDeclaration('monero')

    expect(holdsEgress(serviceOf(seeded(installed(logic, 'XMR_0_1')), grantFor(logic)), principalOf('monero'))).toBe(false)
  })

  it('does not, for a built-in or a principal nobody installed', () => {
    const entries = seeded(installed(node, 'BTC_NET_0_1'))
    const service = serviceOf(entries, grantFor(node), grantFor(node, OTHER_ORIGIN))

    expect(holdsEgress(service, principalOf('node', OTHER_ORIGIN))).toBe(false)
    expect(holdsEgress(service, 'https://site.example')).toBe(false)
  })
})

describe('the seal of an AI agent', () => {
  const agent = { type: 'ai-agent', id: 'helper', name: 'Helper', entry: 'agent.html', panel: 'panel.html' } as const

  it('is a type of the logic class, which has no network of its own', () => {
    expect(REACH_CLASS_BY_TYPE['ai-agent']).toBe('logic')
  })

  it('never holds the network, whichever grant its record carries or switches on', () => {
    const entries = seeded(installed(agent, 'ai-agent'))
    const everything = grantFor(agent, ORIGIN, { grants: ['ai-agent', 'network-node', 'data-gathering', 'tunnel'].map((id) => ({ id, risk: 9, optional: false, on: true })) })

    expect(holdsEgress(serviceOf(entries, everything), principalOf('helper'))).toBe(false)
  })
})

describe('the reach of a protocol integration that names its servers is the servers of the needs it holds', () => {
  const STORAGE = 'rpc.mainnet.ethstorage.io:9545'
  const protocol: ProtocolIntegration = {
    type: 'protocol', id: 'pages', name: 'Pages', schemes: ['pages'], entry: 'host.html',
    net: [{ server: STORAGE, optional: true, why: 'Files kept in EthStorage.' }, { server: 'index.example:443', why: 'Names.' }]
  }
  const principal = principalOf('pages')
  const record = (...net: ReadonlyArray<readonly [string, boolean, boolean]>): IntegrationGrant => grantFor(protocol, ORIGIN, {
    grants: [{ id: 'protocol', risk: 6, optional: false, on: true }, ...net.map(([server, optional, on]) => ({ id: `net:${server}`, risk: 5, optional, on }))]
  })
  const entries = seeded(installed(protocol, 'pages'))

  it('is none while no need is held, however the type is switched', () => {
    expect(holdsEgress(serviceOf(entries, record()), principal)).toBe(false)
    expect(holdsEgress(serviceOf(entries, record([STORAGE, true, false])), principal)).toBe(false)
    expect(egressReach(serviceOf(entries, record([STORAGE, true, false])), principal)).toBeUndefined()
  })

  it('is the server of an optional need once the person turned it on, and no more', () => {
    const service = serviceOf(entries, record([STORAGE, true, true], ['index.example:443', false, false]))
    expect(holdsEgress(service, principal)).toBe(true)
    expect(egressReach(service, principal)).toEqual({ servers: [STORAGE] })
  })

  it('is every server held, a required one included, in the order the declaration lists them', () => {
    expect(egressReach(serviceOf(entries, record(['index.example:443', false, true], [STORAGE, true, true])), principal)).toEqual({ servers: [STORAGE, 'index.example:443'] })
  })

  it('is none when the type\'s own grant is off, or every row of the protocol is', () => {
    const off = grantFor(protocol, ORIGIN, { grants: [{ id: 'protocol', risk: 6, optional: false, on: false }, { id: `net:${STORAGE}`, risk: 5, optional: true, on: true }] })
    expect(holdsEgress(serviceOf(entries, off), principal)).toBe(false)
    expect(holdsEgress(serviceOf(entries.map((entry) => ({ ...entry, state: 'off' as const })), record([STORAGE, true, true])), principal)).toBe(false)
  })

  it('never reaches a server the declaration does not name, whatever the record holds', () => {
    expect(holdsEgress(serviceOf(entries, record(['elsewhere.example:443', true, true])), principal)).toBe(false)
    expect(egressReach(serviceOf(entries, record(['elsewhere.example:443', true, true], [STORAGE, true, true])), principal)).toEqual({ servers: [STORAGE] })
  })

  it('does not take the grant of the type for a reach once it names servers: it holds the internet at large nowhere', () => {
    expect(holdsEgress(serviceOf(entries, grantFor(protocol)), principal)).toBe(false)
  })

  it('is the same for a row the browser ships as for an installed one', () => {
    const shipped = seeded(builtIn('pages', 'protocol', 'pages', { hosted: { origin: ORIGIN, declaration: protocol, declarationHash: declarationHashOf(protocol) } }))
    const held = record([STORAGE, true, true])
    const service = serviceOf(shipped, held)
    expect(shipped[0]?.builtIn).toBe(true)
    expect(shipped[0]?.principal).toBe(principal)
    expect(egressReach(service, principal)).toEqual(egressReach(serviceOf(entries, held), principal))
    expect(holdsEgress(service, principal)).toBe(true)
  })

  it('keeps the reach a network node has by its type: the whole of what the egress rule allows', () => {
    const service = serviceOf(seeded(installed(node, 'BTC_NET_0_1')), grantFor(node))
    expect(egressReach(service, principalOf('node'))).toEqual({})
  })
})

describe('the reach of a protocol integration that names no servers is the reach of its type', () => {
  const open: ProtocolIntegration = { type: 'protocol', id: 'peers', name: 'Peers', schemes: ['peers'], entry: 'host.html' }
  const closed: ProtocolIntegration = { ...open, id: 'closed', schemes: ['closed'], net: [] }
  const typeGrant = (declaration: ProtocolIntegration, on = true): IntegrationGrant => grantFor(declaration, ORIGIN, { grants: [{ id: 'protocol', risk: 6, optional: false, on }] })

  it('is every public server, as a network node: the grant of the type is all it takes', () => {
    const service = serviceOf(seeded(installed(open, 'peers')), typeGrant(open))
    expect(egressReach(service, principalOf('peers'))).toEqual({})
    expect(holdsEgress(service, principalOf('peers'))).toBe(true)
    expect(egressReachKey(service, principalOf('peers'))).toBe('type')
  })

  it('is none when the grant of the type is off, or the row is', () => {
    expect(holdsEgress(serviceOf(seeded(installed(open, 'peers')), typeGrant(open, false)), principalOf('peers'))).toBe(false)
    expect(holdsEgress(serviceOf(seeded(installed(open, 'peers')).map((entry) => ({ ...entry, state: 'off' as const })), typeGrant(open)), principalOf('peers'))).toBe(false)
  })

  it('is none for an empty list of servers, whatever the type holds: a list, even an empty one, narrows it', () => {
    const service = serviceOf(seeded(installed(closed, 'closed')), typeGrant(closed))
    expect(egressReach(service, principalOf('closed'))).toBeUndefined()
    expect(egressReachKey(service, principalOf('closed'))).toBe('none')
  })

  it('is the same for a row the browser ships as for an installed one', () => {
    const shipped = seeded(builtIn('peers', 'protocol', 'peers', { hosted: { origin: ORIGIN, declaration: open, declarationHash: declarationHashOf(open) } }))
    expect(shipped[0]?.builtIn).toBe(true)
    expect(egressReach(serviceOf(shipped, typeGrant(open)), principalOf('peers'))).toEqual({})
  })

  it('is none for a protocol whose declaration cannot be read: it says nothing about its servers', () => {
    const unread = seeded(installed(open, 'peers')).map(({ declaration: _declaration, ...entry }) => entry)
    expect(egressReach(serviceOf(unread, typeGrant(open)), principalOf('peers'))).toBeUndefined()
  })
})

describe('the key that says whether an integration\'s reach moved', () => {
  const protocol: ProtocolIntegration = { type: 'protocol', id: 'pages', name: 'Pages', schemes: ['pages'], entry: 'host.html', net: [{ server: 'a.example:443', optional: true, why: 'A.' }, { server: 'b.example:443', optional: true, why: 'B.' }] }
  const entries = seeded(installed(protocol, 'pages'))
  const reach = (...on: readonly string[]): string => egressReachKey(serviceOf(entries, grantFor(protocol, ORIGIN, { grants: [{ id: 'protocol', risk: 6, optional: false, on: true }, ...['a.example:443', 'b.example:443'].map((server) => ({ id: `net:${server}`, risk: 5, optional: true, on: on.includes(server) }))] })), principalOf('pages'))

  it('differs between none, one server and two, and between two servers, and not with the order they were switched in', () => {
    const keys = [reach(), reach('a.example:443'), reach('b.example:443'), reach('a.example:443', 'b.example:443')]
    expect(new Set(keys).size).toBe(4)
    expect(reach('b.example:443', 'a.example:443')).toBe(reach('a.example:443', 'b.example:443'))
  })

  it('moves when one of two servers is turned on or off while the other stays on, in each direction, and that ends a host started under the old one', () => {
    const before = reach('a.example:443')
    for (const after of [reach('a.example:443', 'b.example:443'), reach('b.example:443'), reach()]) {
      expect(after).not.toBe(before)
      expect(reachEndsHost(before, after)).toBe(true)
      expect(reachEndsHost(after, before)).toBe(true)
    }
    expect(reach('a.example:443', 'b.example:443')).toBe('servers:a.example:443,b.example:443')
    expect(reachEndsHost(reach('a.example:443', 'b.example:443'), reach('b.example:443', 'a.example:443'))).toBe(false)
  })

  it('tells a network node, which keeps the type\'s reach, from one that holds nothing', () => {
    const nodes = seeded(installed(node, 'BTC_NET_0_1'))
    expect(egressReachKey(serviceOf(nodes, grantFor(node)), principalOf('node'))).not.toBe(egressReachKey(serviceOf(nodes), principalOf('node')))
  })
})

describe('what a host is started with, and when a change of reach ends it', () => {
  const protocol: ProtocolIntegration = { type: 'protocol', id: 'pages', name: 'Pages', schemes: ['pages'], entry: 'host.html', net: [{ server: 'a.example:443', optional: true, why: 'A.' }] }
  const entries = seeded(installed(protocol, 'pages'))
  const held = (on: boolean): Parameters<typeof holdsEgress>[0] => serviceOf(entries, grantFor(protocol, ORIGIN, { grants: [{ id: 'protocol', risk: 6, optional: false, on: true }, { id: 'net:a.example:443', risk: 5, optional: true, on }] }))

  it('is the network when a need is held, the key of the reach it was started under, and the servers held', () => {
    expect(hostEgress(held(true), principalOf('pages'))).toEqual({ egress: true, reach: egressReachKey(held(true), principalOf('pages')), servers: ['a.example:443'] })
    expect(hostEgress(held(false), principalOf('pages'))).toEqual({ egress: false, reach: 'none' })
  })

  it('ends a host that moved from none to anything, from one set of servers to another, and from servers to none', () => {
    expect(reachEndsHost('none', 'type')).toBe(true)
    expect(reachEndsHost('none', 'servers:a.example:443')).toBe(true)
    expect(reachEndsHost('servers:a.example:443', 'servers:a.example:443,b.example:443')).toBe(true)
    expect(reachEndsHost('servers:a.example:443', 'none')).toBe(true)
  })

  it('leaves a host whose reach did not move, and one that held the whole of the egress rule and lost it, to the sockets that end', () => {
    expect(reachEndsHost('none', 'none')).toBe(false)
    expect(reachEndsHost('servers:a.example:443', 'servers:a.example:443')).toBe(false)
    expect(reachEndsHost('type', 'type')).toBe(false)
    expect(reachEndsHost('type', 'none')).toBe(false)
  })
})

describe('the servers a host is told it holds', () => {
  const two: ProtocolIntegration = { type: 'protocol', id: 'pages', name: 'Pages', schemes: ['pages'], entry: 'host.html', net: [{ server: 'a.example:443', optional: true, why: 'A.' }, { server: 'b.example:443', optional: true, why: 'B.' }] }
  const open: ProtocolIntegration = { type: 'protocol', id: 'peers', name: 'Peers', schemes: ['peers'], entry: 'host.html' }
  const held = (declaration: ProtocolIntegration, ...on: readonly string[]): Parameters<typeof holdsEgress>[0] => serviceOf(seeded(installed(declaration, declaration.id)), grantFor(declaration, ORIGIN, {
    grants: [{ id: 'protocol', risk: 6, optional: false, on: true }, ...(declaration.net ?? []).map((need) => ({ id: `net:${need.server}`, risk: 5, optional: true, on: on.includes(need.server) }))]
  }))
  const servers = (service: Parameters<typeof holdsEgress>[0], id: string): readonly string[] | undefined => hostEgress(service, principalOf(id)).servers

  it('is nothing when the declaration lists no server: the host reaches any public server and is told no list', () => {
    expect(hostEgress(held(open), principalOf('peers'))).toEqual({ egress: true, reach: 'type' })
    expect('servers' in hostEgress(held(open), principalOf('peers'))).toBe(false)
  })

  it('is nothing while every listed server is off, since the host then holds no network at all', () => {
    expect(hostEgress(held(two), principalOf('pages'))).toEqual({ egress: false, reach: 'none' })
  })

  it('is the one server that is on, whichever of the two it is', () => {
    expect(servers(held(two, 'a.example:443'), 'pages')).toEqual(['a.example:443'])
    expect(servers(held(two, 'b.example:443'), 'pages')).toEqual(['b.example:443'])
  })

  it('is both once both are on, in the order the declaration lists them whatever order they were switched in', () => {
    expect(servers(held(two, 'b.example:443', 'a.example:443'), 'pages')).toEqual(['a.example:443', 'b.example:443'])
  })

  it('is the list the dial check reads: the same servers as the reach the broker holds', () => {
    for (const on of [['a.example:443'], ['b.example:443'], ['a.example:443', 'b.example:443']]) {
      const service = held(two, ...on)
      expect(servers(service, 'pages')).toEqual(egressReach(service, principalOf('pages'))?.servers)
    }
  })
})

describe('a host of an integration that declares a socket capability', () => {
  const declaring = (capabilities: Record<string, unknown>): ReturnType<typeof nodeDeclaration> => ({ ...nodeDeclaration('node', ['BTC_NET_0_1']), capabilities } as never)
  const resolver = resolverDeclaration('listener', ['listen'])

  it('is given the network without the grant of its type, and reaches nothing through the type: the broker allows each socket by what was granted', () => {
    const asking = declaring({ net: { tcp: { listen: { local: ['8333'] } } } })
    const service = serviceOf(seeded(installed(asking, 'BTC_NET_0_1')))

    expect(hostEgress(service, principalOf('node'))).toEqual({ egress: true, reach: 'none' })
    expect(holdsEgress(service, principalOf('node'))).toBe(false)
  })

  it('is given the network whatever its type, a type outside the egress class included', () => {
    const asking = { ...resolver, capabilities: { net: { udp: { bind: { local: ['6881'] } } } } } as never

    expect(REACH_CLASS_BY_TYPE['name-resolution']).toBe('logic')
    expect(hostEgress(serviceOf(seeded(installed(asking, 'listen'))), principalOf('listener')).egress).toBe(true)
  })

  it('is given none when it declares no socket capability, or when its row is off', () => {
    expect(hostEgress(serviceOf(seeded(installed(resolver, 'listen'))), principalOf('listener'))).toEqual({ egress: false, reach: 'none' })
    expect(hostEgress(serviceOf(seeded(installed(declaring({ secrets: {} }), 'BTC_NET_0_1'))), principalOf('node'))).toEqual({ egress: false, reach: 'none' })
    const off = seeded(installed(declaring({ net: { tcp: { connect: ['127.0.0.1:11434'] } } }), 'BTC_NET_0_1')).map((entry) => ({ ...entry, state: 'off' as const }))
    expect(hostEgress(serviceOf(off), principalOf('node'))).toEqual({ egress: false, reach: 'none' })
  })
})
