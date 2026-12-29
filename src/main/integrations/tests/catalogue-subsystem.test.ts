import { afterEach, describe, expect, it } from 'vitest'
import type { WebsiteScore } from '../../../contracts/index.js'
import { NAME_ROUTER } from '../../../protocols/name-router.js'
import type { NameRow } from '../../../protocols/name-router.js'
import { routeDomains, routeNothing } from '../../../protocols/tests/name-router.test-helpers.js'
import { claimIpfsAndSwarm, releaseSchemes } from '../../../protocols/tests/package-schemes.test-helpers.js'
import { callerOf, levelOfAddress, servesName } from '../catalogue-subsystem.js'

const CID_ADDRESS = `ipfs://bafy${'a'.repeat(50)}`

afterEach(() => { routeNothing(); releaseSchemes() })

describe('the caller the score of a catalogue entry is looked up as', () => {
  it('is the https origin of a name, under whichever top-level domain a name resolver serves', () => {
    routeDomains('eth', 'fixturens')
    expect(callerOf('node.eth')).toBe('https://node.eth')
    expect(callerOf('node.fixturens')).toBe('https://node.fixturens')
    expect(callerOf('deep.node.fixturens')).toBe('https://deep.node.fixturens')
  })

  it('follows the resolvers the person has on: a domain no resolver serves any more is the address itself', () => {
    routeDomains('fixturens')
    expect(callerOf('node.fixturens')).toBe('https://node.fixturens')
    routeNothing()
    expect(callerOf('node.fixturens')).toBe('node.fixturens')
  })

  it('is the address itself for a name no resolver serves and for a content address no served scheme holds', () => {
    routeDomains('fixturens')
    expect(callerOf('node.nobody')).toBe('node.nobody')
    expect(callerOf(CID_ADDRESS)).toBe(CID_ADDRESS)
  })

  it('is an origin for a content address a served scheme holds, which the lookup reads in the caller\'s own space and cannot read in an address', () => {
    claimIpfsAndSwarm()
    expect(callerOf(CID_ADDRESS)).toBe(`https://${CID_ADDRESS.slice('ipfs://'.length)}.ipfs.orivon`)
    expect(new URL(callerOf(CID_ADDRESS)).origin).toBe(callerOf(CID_ADDRESS))
  })
})

const resolver = (state: NameRow['state'] = 'on'): NameRow => ({ kind: 'integration', id: 'resolver', state })
const engineRow = (state: NameRow['state'] = 'on'): NameRow => ({ kind: 'engine', id: 'engine', state })

describe('whether a name resolver the person has on serves a name', () => {
  it('is so for a name under a domain a resolver that is on is asked for, whichever the domain is', () => {
    routeDomains('eth', 'fixturens')
    expect(servesName('node.eth')).toBe(true)
    expect(servesName('node.fixturens')).toBe(true)
    expect(servesName('node.nobody')).toBe(false)
    routeNothing()
    expect(servesName('node.fixturens')).toBe(false)
  })

  it.each(['off', 'stopped', 'revoked'] as const)('is not so once the only resolver of the domain is %s, though the domain stays on the integration path', (state) => {
    NAME_ROUTER.setGroups([{ key: '.fixturens', rows: [resolver(state), engineRow()] }])
    expect(NAME_ROUTER.pathOf('node.fixturens')).toBe('integration')
    expect(servesName('node.fixturens')).toBe(false)
    expect(callerOf('node.fixturens')).toBe('node.fixturens')
  })

  it('is not so for a domain whose engine row is off and nothing above it is on, nor after the registry could not be read', () => {
    NAME_ROUTER.setGroups([{ key: '.fixturens', rows: [resolver('off'), engineRow('off')] }])
    expect(servesName('node.fixturens')).toBe(false)
    routeDomains('fixturens')
    expect(servesName('node.fixturens')).toBe(true)
    NAME_ROUTER.failClosed()
    expect(servesName('node.fixturens')).toBe(false)
    expect(servesName('anything.example')).toBe(false)
  })

  it('is so through a resolver placed for every other name: an ordinary web address is offered, and its score is asked as its site', () => {
    NAME_ROUTER.setGroups([{ key: '*', rows: [resolver(), engineRow()] }])
    expect(NAME_ROUTER.otherPath()).toBe('integration')
    for (const name of ['example.com', 'shop.example.net', 'node.fixturens']) {
      expect(servesName(name), name).toBe(true)
      expect(callerOf(name), name).toBe(`https://${name}`)
    }
  })

  it('is not so through a resolver of every other name while it is off, stopped or revoked, or below the engine row', () => {
    for (const state of ['off', 'stopped', 'revoked'] as const) {
      NAME_ROUTER.setGroups([{ key: '*', rows: [resolver(state), engineRow()] }])
      expect(servesName('example.com'), state).toBe(false)
      expect(callerOf('example.com'), state).toBe('example.com')
    }
    NAME_ROUTER.setGroups([{ key: '*', rows: [engineRow(), resolver()] }])
    expect(servesName('example.com')).toBe(false)
    NAME_ROUTER.failClosed()
    expect(servesName('example.com')).toBe(false)
  })

  it('is never so for a special-use name, a developer folder, an address or a content address, whichever resolver is on', () => {
    NAME_ROUTER.setGroups([{ key: '*', rows: [resolver(), engineRow()] }, { key: '.fixturens', rows: [resolver()] }])
    for (const name of ['x.localhost', 'node.test', 'slug.unpacked.invalid', 'printer.local', 'x.ipfs.orivon', 'localhost', '127.0.0.1', CID_ADDRESS]) {
      expect(servesName(name), name).toBe(false)
      expect(callerOf(name), name).toBe(name)
    }
    expect(servesName('node.fixturens')).toBe(true)
    expect(callerOf('node.fixturens')).toBe('https://node.fixturens')
  })

  it('leaves a name to the group that holds its domain: a resolver of every other name does not serve what an own group has off', () => {
    NAME_ROUTER.setGroups([{ key: '*', rows: [resolver(), engineRow()] }, { key: '.fixturens', rows: [resolver('off'), engineRow()] }, { key: '.nobody', rows: [engineRow()] }])
    expect(servesName('node.fixturens')).toBe(false)
    expect(servesName('node.nobody')).toBe(false)
    expect(servesName('node.other')).toBe(true)
  })

  it('counts a group the person made for an Internet top-level domain like any other', () => {
    NAME_ROUTER.setGroups([{ key: '.com', rows: [resolver(), engineRow()] }])
    expect(servesName('shop.com')).toBe(true)
    expect(servesName('shop.net')).toBe(false)
  })
})

describe('the level of a catalogue entry', () => {
  function asked (answer: WebsiteScore) {
    const calls: Array<[string, string]> = []
    const ctx = { websiteScore: (caller: string, address: string): Promise<WebsiteScore> => { calls.push([caller, address]); return Promise.resolve(answer) } }
    return { ctx, calls }
  }

  it('is asked of the score lookup as the site, for a name under a top-level domain a resolver serves', async () => {
    routeDomains('fixturens')
    const { ctx, calls } = asked({ provider: 'Test provider', level: 3 })
    expect(await levelOfAddress(ctx, 'node.fixturens')).toBe(3)
    expect(calls).toEqual([['https://node.fixturens', 'node.fixturens']])
  })

  it('is asked as the content address itself for an entry at a content address', async () => {
    const { ctx, calls } = asked({ provider: 'Test provider', level: 2 })
    expect(await levelOfAddress(ctx, CID_ADDRESS)).toBe(2)
    expect(calls).toEqual([[CID_ADDRESS, CID_ADDRESS]])
  })

  it('is null when the provider rates it nowhere, and unsaid when no provider answers or none is on', async () => {
    expect(await levelOfAddress(asked({ provider: 'Test provider', level: null }).ctx, CID_ADDRESS)).toBeNull()
    expect(await levelOfAddress(asked({ provider: null, level: null }).ctx, CID_ADDRESS)).toBeUndefined()
    expect(await levelOfAddress({ websiteScore: undefined }, CID_ADDRESS)).toBeUndefined()
  })
})
