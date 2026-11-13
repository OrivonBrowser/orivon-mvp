import { describe, expect, it } from 'vitest'
import type { NamePath } from '../../../../protocols/name-router.js'
import { createNameFeed } from '../name-feed.js'
import { leftToComputer, listsOf } from '../name-routing.js'
import { DIRECT_BASE, FRONT, runComposed } from './name-script.test-helpers.js'
import type { NameRouting } from '../name-routing.js'

const TABLE = { integrationDomains: () => ['eth', 'orivon', 'orv'], engineDomains: () => ['sol'], otherPath: (): NamePath => 'engine' }

describe('what a script is composed under', () => {
  it('is nothing while the name front does not listen, so that no name is sent anywhere', () => {
    expect(createNameFeed({ router: TABLE, frontPort: () => undefined, launchSuffixes: () => ['eth', 'orivon'], developerHosts: () => [] })()).toBeUndefined()
  })

  it('is the front\'s port, the router\'s sets and the launch map, read each time it is asked', () => {
    let port: number | undefined = 4321
    let other: NamePath = 'engine'
    const feed = createNameFeed({ router: { ...TABLE, otherPath: () => other }, frontPort: () => port, launchSuffixes: () => ['eth', 'orivon'], developerHosts: () => [] })
    expect(feed()).toEqual({ port: 4321, integration: ['eth', 'orivon', 'orv'], engine: ['sol'], other: 'engine', launchHeld: ['eth', 'orivon'], developerHosts: [] })
    port = 4400
    other = 'integration'
    expect(feed()).toMatchObject({ port: 4400, other: 'integration' })
    port = undefined
    expect(feed()).toBeUndefined()
  })

  it('carries the hosts a developer run maps to loopback, as the run has them when it is asked', () => {
    let hosts: readonly string[] = []
    const feed = createNameFeed({ router: TABLE, frontPort: () => 4321, launchSuffixes: () => ['eth'], developerHosts: () => hosts })
    expect(feed()?.developerHosts).toEqual([])
    hosts = ['clipboardprobe.eth', 'thelounge.orivonstack.eth']
    expect(feed()?.developerHosts).toEqual(['clipboardprobe.eth', 'thelounge.orivonstack.eth'])
  })
})

describe('what the launch map still decides', () => {
  const held = (integration: readonly string[] = ['eth', 'orivon', 'orv']): NameRouting => ({ port: 4321, integration, engine: [], other: 'engine', launchHeld: ['eth', 'orivon'], developerHosts: [] })

  it('is the answer for a launch name the table does not put on the integration path: DIRECT, for the resolver rules to carry, and the front for one it does', () => {
    const hosts = ['x.eth', 'x.eth.', 'x.orivon', 'x.eth..y', 'x.orv', 'x.sol', 'x.com', 'localhost', '10.0.0.1']
    const carried = runComposed(DIRECT_BASE, held(['orv']))
    const named = runComposed(DIRECT_BASE, held())
    const changed = hosts.filter((host) => carried.answer(`https://${host}/`, host) !== named.answer(`https://${host}/`, host))
    expect(changed).toEqual(['x.eth', 'x.eth.', 'x.orivon', 'x.eth..y'])
    for (const host of changed) {
      expect(carried.answer(`https://${host}/`, host)).toBe('DIRECT')
      expect(named.answer(`https://${host}/`, host)).toBe(FRONT)
    }
  })

  it('is the lists the script is made from: a launch name is on the front\'s list when the table puts it on the integration path, else on the direct list', () => {
    expect(listsOf(held())).toEqual({ front: ['eth', 'orivon', 'orv'], direct: [], engine: [], developer: [], otherOnFront: false })
    expect(listsOf(held(['orv']))).toEqual({ front: ['orv'], direct: ['eth', 'orivon'], engine: [], developer: [], otherOnFront: false })
  })

  it('leaves the hosts the script answers itself out of the addresses the copy is checked with', () => {
    for (const integration of [['orv'], ['eth', 'orivon', 'orv']]) {
      const left = leftToComputer(held(integration))
      for (const host of ['x.eth', 'x.eth.', 'x.orivon', 'x.orv', 'x.eth..y']) expect(left(host), `${host} ${integration.join()}`).toBe(false)
      for (const host of ['example.com', 'x.sol', 'intranet', '10.0.0.1', '::1', 'a.0x7f']) expect(left(host), host).toBe(true)
    }
    expect(leftToComputer({ ...held(), other: 'integration' })('example.com')).toBe(false)
    expect(leftToComputer({ ...held(), other: 'integration', engine: ['com'] })('example.com')).toBe(true)
    expect(leftToComputer({ ...held(), other: 'integration' })('intranet')).toBe(true)
  })
})
