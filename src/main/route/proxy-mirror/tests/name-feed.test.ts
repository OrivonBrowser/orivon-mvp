import { describe, expect, it } from 'vitest'
import type { NamePath } from '../../../../protocols/name-router.js'
import { createNameFeed } from '../name-feed.js'
import { leftToComputer, listsOf } from '../name-routing.js'
import { DIRECT_BASE, FRONT, runComposed } from './name-script.test-helpers.js'
import type { NameRouting } from '../name-routing.js'

const TABLE = { integrationDomains: () => ['eth', 'orivon', 'orv'], engineDomains: () => ['sol'], otherPath: (): NamePath => 'engine' }

describe('what a script is composed under', () => {
  it('is nothing while the name front does not listen, so that no name is sent anywhere', () => {
    expect(createNameFeed({ router: TABLE, frontPort: () => undefined, developerHosts: () => [] })()).toBeUndefined()
  })

  it('is the front\'s port and the router\'s sets, read each time it is asked', () => {
    let port: number | undefined = 4321
    let other: NamePath = 'engine'
    const feed = createNameFeed({ router: { ...TABLE, otherPath: () => other }, frontPort: () => port, developerHosts: () => [] })
    expect(feed()).toEqual({ port: 4321, integration: ['eth', 'orivon', 'orv'], engine: ['sol'], other: 'engine', developerHosts: [] })
    port = 4400
    other = 'integration'
    expect(feed()).toMatchObject({ port: 4400, other: 'integration' })
    port = undefined
    expect(feed()).toBeUndefined()
  })

  it('carries the hosts a developer run maps to loopback, as the run has them when it is asked', () => {
    let hosts: readonly string[] = []
    const feed = createNameFeed({ router: TABLE, frontPort: () => 4321, developerHosts: () => hosts })
    expect(feed()?.developerHosts).toEqual([])
    hosts = ['clipboardprobe.eth', 'thelounge.orivonstack.eth']
    expect(feed()?.developerHosts).toEqual(['clipboardprobe.eth', 'thelounge.orivonstack.eth'])
  })
})

describe('what the lists of a script say', () => {
  const named = (integration: readonly string[] = ['eth', 'orivon', 'orv']): NameRouting => ({ port: 4321, integration, engine: [], other: 'engine', developerHosts: [] })

  it('is the lists the script is made from: the router\'s integration domains on the front\'s list, and nothing held aside for the resolver rules', () => {
    expect(listsOf(named())).toEqual({ front: ['eth', 'orivon', 'orv'], engine: [], developer: [], otherOnFront: false })
    expect(listsOf(named(['orv']))).toEqual({ front: ['orv'], engine: [], developer: [], otherOnFront: false })
  })

  it('answers a name the table keeps off the integration path with the computer\'s own answer, never DIRECT', () => {
    const hosts = ['x.eth', 'x.eth.', 'x.orivon', 'x.eth..y', 'x.orv', 'x.sol', 'x.com', 'localhost', '10.0.0.1']
    const carried = runComposed(DIRECT_BASE, named(['orv']))
    const all = runComposed(DIRECT_BASE, named())
    const changed = hosts.filter((host) => carried.answer(`https://${host}/`, host) !== all.answer(`https://${host}/`, host))
    expect(changed).toEqual(['x.eth', 'x.eth.', 'x.orivon', 'x.eth..y'])
    for (const host of changed) expect(all.answer(`https://${host}/`, host)).toBe(FRONT)
  })

  it('leaves the hosts the script answers itself out of the addresses the copy is checked with', () => {
    const left = leftToComputer(named())
    for (const host of ['x.eth', 'x.eth.', 'x.orivon', 'x.orv', 'x.eth..y']) expect(left(host), host).toBe(false)
    for (const host of ['example.com', 'x.sol', 'intranet', '10.0.0.1', '::1', 'a.0x7f']) expect(left(host), host).toBe(true)
    expect(leftToComputer({ ...named(), other: 'integration' })('example.com')).toBe(false)
    expect(leftToComputer({ ...named(), other: 'integration', engine: ['com'] })('example.com')).toBe(true)
    expect(leftToComputer({ ...named(), other: 'integration' })('intranet')).toBe(true)
  })
})
