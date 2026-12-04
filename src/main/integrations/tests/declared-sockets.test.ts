import { describe, expect, it } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { declaresListener, declaresSocketKind } from '../declared-sockets.js'

const asking = (net: unknown): Pick<Integration, 'capabilities'> => ({ capabilities: { net } as unknown as NonNullable<Integration['capabilities']> })

describe('a declaration that names a socket kind', () => {
  it.each([
    ['a connect', { tcp: { connect: [{ host: 'a.example', port: 80 }] } }],
    ['a loopback listen', { tcp: { listen: { local: [{ from: 8080, to: 8080 }] } } }],
    ['a network listen', { tcp: { listen: { network: [{ from: 8080, to: 8080 }] } } }],
    ['a local datagram bind', { udp: { bind: { local: [{ from: 6881, to: 6881 }] } } }],
    ['a network datagram bind', { udp: { bind: { network: [{ from: 6881, to: 6881 }] } } }],
    ['a send', { udp: { send: [{ host: 'a.example', port: 6881 }] } }],
    ['an https connect', { https: { connect: ['a.example'] } }]
  ])('is read for %s', (_name, net) => {
    expect(declaresSocketKind(asking(net))).toBe(true)
  })

  it('is not read for a declaration with no capabilities, no net, or only empty lists', () => {
    expect(declaresSocketKind({})).toBe(false)
    expect(declaresSocketKind({ capabilities: {} })).toBe(false)
    expect(declaresSocketKind(asking({}))).toBe(false)
    expect(declaresSocketKind(asking({ tcp: { connect: [], listen: { local: [], network: [] } }, udp: { bind: {}, send: [] }, https: { connect: [] } }))).toBe(false)
  })
})

describe('a declaration that lists a port to listen on', () => {
  it.each([
    ['a loopback listen', { tcp: { listen: { local: ['1633-1634'] } } }],
    ['a network listen', { tcp: { listen: { network: ['4001'] } } }]
  ])('is a node for %s: its page holds a port that two copies of it cannot', (_name, net) => {
    expect(declaresListener(asking(net))).toBe(true)
  })

  it('is not read for a connect, a send, a datagram bind, or empty lists', () => {
    expect(declaresListener({})).toBe(false)
    expect(declaresListener({ capabilities: {} })).toBe(false)
    expect(declaresListener(asking({ tcp: { connect: ['*:*'] }, udp: { bind: { local: ['49152-65535'] }, send: ['*:*'] }, https: { connect: ['a.example'] } }))).toBe(false)
    expect(declaresListener(asking({ tcp: { listen: { local: [], network: [] } } }))).toBe(false)
  })
})
