import { describe, expect, it } from 'vitest'
import type { NamePath } from '../../../../protocols/name-router.js'
import { createNameFeed, LAUNCH_NAMES_ON_FRONT } from '../name-feed.js'
import { leftToComputer, listsOf } from '../name-routing.js'
import { nameScriptSource } from '../name-script.js'
import { DIRECT_BASE, FRONT, runComposed } from './name-script.test-helpers.js'
import type { NameRouting } from '../name-routing.js'

const TABLE = { integrationDomains: () => ['eth', 'orivon', 'orv'], engineDomains: () => ['sol'], otherPath: (): NamePath => 'engine' }

describe('what a script is composed under', () => {
  it('is nothing while the name front does not listen, so that no name is sent anywhere', () => {
    expect(createNameFeed({ router: TABLE, frontPort: () => undefined, launchSuffixes: () => ['eth', 'orivon'] })()).toBeUndefined()
  })

  it('is the front\'s port, the router\'s sets and the launch map, read each time it is asked', () => {
    let port: number | undefined = 4321
    let other: NamePath = 'engine'
    const feed = createNameFeed({ router: { ...TABLE, otherPath: () => other }, frontPort: () => port, launchSuffixes: () => ['eth', 'orivon'], launchOnFront: true })
    expect(feed()).toEqual({ port: 4321, integration: ['eth', 'orivon', 'orv'], engine: ['sol'], other: 'engine', launchHeld: ['eth', 'orivon'], launchOnFront: true })
    port = 4400
    other = 'integration'
    expect(feed()).toMatchObject({ port: 4400, other: 'integration' })
    port = undefined
    expect(feed()).toBeUndefined()
  })

  it('has the launch names stay DIRECT until the one switch is turned on, and that switch is off in this build', () => {
    expect(LAUNCH_NAMES_ON_FRONT).toBe(false)
    const feed = createNameFeed({ router: TABLE, frontPort: () => 4321, launchSuffixes: () => ['eth', 'orivon'] })
    expect(feed()?.launchOnFront).toBe(false)
  })
})

describe('what the switch changes', () => {
  const held = (launchOnFront: boolean): NameRouting => ({ port: 4321, integration: ['eth', 'orivon', 'orv'], engine: [], other: 'engine', launchHeld: ['eth', 'orivon'], launchOnFront })

  it('is the answer for the names the launch map holds, and for no other host', () => {
    const hosts = ['x.eth', 'x.eth.', 'x.orivon', 'x.eth..y', 'x.orv', 'x.sol', 'x.com', 'localhost', '10.0.0.1']
    const off = runComposed(DIRECT_BASE, held(false))
    const on = runComposed(DIRECT_BASE, held(true))
    const changed = hosts.filter((host) => off.answer(`https://${host}/`, host) !== on.answer(`https://${host}/`, host))
    expect(changed).toEqual(['x.eth', 'x.eth.', 'x.orivon', 'x.eth..y'])
    for (const host of changed) {
      expect(off.answer(`https://${host}/`, host)).toBe('DIRECT')
      expect(on.answer(`https://${host}/`, host)).toBe(FRONT)
    }
  })

  it('is the lists the script is made from: the launch names move from the direct list to the front\'s', () => {
    expect(listsOf(held(false))).toEqual({ front: ['orv'], direct: ['eth', 'orivon'], engine: [], otherOnFront: false })
    expect(listsOf(held(true))).toEqual({ front: ['eth', 'orivon', 'orv'], direct: [], engine: [], otherOnFront: false })
  })

  it('is a script text that differs, so that turning it on is a new config for every session', () => {
    expect(nameScriptSource(DIRECT_BASE, held(false))).not.toBe(nameScriptSource(DIRECT_BASE, held(true)))
  })

  it('leaves the hosts the script answers itself out of the addresses the copy is checked with, under either setting', () => {
    for (const on of [false, true]) {
      const left = leftToComputer(held(on))
      for (const host of ['x.eth', 'x.eth.', 'x.orivon', 'x.orv', 'x.eth..y']) expect(left(host), `${host} ${String(on)}`).toBe(false)
      for (const host of ['example.com', 'x.sol', 'intranet', '10.0.0.1', '::1', 'a.0x7f']) expect(left(host), host).toBe(true)
    }
    expect(leftToComputer({ ...held(true), other: 'integration' })('example.com')).toBe(false)
    expect(leftToComputer({ ...held(true), other: 'integration', engine: ['com'] })('example.com')).toBe(true)
    expect(leftToComputer({ ...held(true), other: 'integration' })('intranet')).toBe(true)
  })
})
